import { get } from '../api.js';
import { mostrarErro } from './toast.js';
import { formatarMoeda, formatarDataBr } from '../masks.js';
import { placaHtml } from './placa.js';
import { esc } from '../html.js';

// Visao EM BLOCOS das multas: cada infracao junto com a multa por nao identificacao do condutor que ela gerou (ou o prazo
// que ainda da para cumprir). Os blocos vem prontos da API (GET /multas/pares); aqui so filtro e desenho.

const FILTROS = [
  { chave: 'todas', titulo: 'Todas', aceita: () => true },
  { chave: 'aberto', titulo: 'Prazo aberto', aceita: (b) => b.situacao === 'prazo_aberto' || b.situacao === 'indicado_prazo_aberto' },
  { chave: 'geraram', titulo: 'Geraram penalidade', aceita: (b) => b.situacao === 'gerou_penalidade' || b.situacao === 'sem_origem' },
  { chave: 'vencido', titulo: 'Vencidas sem indicar', aceita: (b) => b.situacao === 'prazo_vencido' },
];

const STATUS_CURTO = { AguardandoIndicacao: 'Aguardando indicacao', CondutorIndicado: 'Condutor indicado', NaoIndicado: 'Nao indicado', Paga: 'Paga', Recorrida: 'Recorrida', Cancelada: 'Cancelada' };

function textoDias(n) {
  if (n === 0) return 'vence hoje';
  return n === 1 ? 'falta 1 dia' : `faltam ${n} dias`;
}

function seloSituacao(b) {
  const prazo = b.origem ? formatarDataBr(b.origem.prazo_indicacao) : '';
  const urgente = b.dias_restantes !== null && b.dias_restantes <= 5 ? 'badge-critico' : 'badge-atencao';
  switch (b.situacao) {
    case 'gerou_penalidade': return '<span class="badge-critico">Gerou nao identificacao</span>';
    case 'sem_origem': return '<span class="badge-critico">Nao identificacao</span>';
    case 'prazo_aberto': return `<span class="${urgente}">Indicar ate ${prazo} (${textoDias(b.dias_restantes)})</span>`;
    case 'indicado_prazo_aberto': return `<span class="${b.dias_restantes <= 5 ? 'badge-atencao' : 'badge-neutro'}">Marcada como indicada &middot; ${b.dias_restantes === 0 ? 'prazo vence hoje' : `prazo ${prazo}`}</span>`;
    case 'prazo_vencido': return `<span class="badge-atencao">Prazo venceu em ${prazo}</span>`;
    case 'indicado': return '<span class="badge-sucesso">Condutor indicado</span>';
    case 'marcada_nao_indicada': return '<span class="badge-critico">Marcada como nao indicada</span>';
    case 'sem_indicacao': return '<span class="badge-neutro">Nao pede indicacao de condutor</span>';
    default: return `<span class="badge-neutro">${STATUS_CURTO[b.origem?.status] || '-'}</span>`;
  }
}

function linhaPendente(b) {
  if (b.estimativa_penalidade === null) return '';
  const textos = {
    prazo_vencido: 'Penalidade ainda nao chegou (o prazo ja venceu)',
    prazo_aberto: 'Se nao indicar ate o prazo, vem a penalidade por nao identificacao',
    indicado_prazo_aberto: 'Se a indicacao nao foi enviada ao orgao ate o prazo, vem a penalidade',
  };
  return `
    <div class="mt-2 flex flex-wrap items-center gap-x-3 border-t border-slate-200 pt-2 pl-5 text-xs text-slate-500">
      <span class="min-w-0 flex-1">&#8627; ${textos[b.situacao]}</span>
      <span class="whitespace-nowrap">cerca de ${formatarMoeda(b.estimativa_penalidade)}</span>
    </div>`;
}

function botoesDe(multa, acoes) {
  return acoes(multa).map((a, i) => `<button type="button" class="text-xs font-medium text-accent-fg hover:underline" data-acao="${multa.id}:${i}">${esc(a.label)}</button>`).join('');
}

function linhaMulta(multa, { filha, selo, acoes }) {
  const detalhe = [multa.data_infracao ? formatarDataBr(multa.data_infracao) : null, filha ? 'Nao identificacao do condutor' : multa.descricao, multa.motorista_nome || 'Sem motorista']
    .filter(Boolean).map(esc).join(' &middot; ');
  return `
    <div class="${filha ? 'mt-2 border-t border-slate-200 pt-2 pl-5' : ''}">
      <div class="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div class="min-w-0 flex-1 basis-64">
          <p class="flex items-center gap-2 text-sm font-semibold text-slate-900">${filha ? '<span aria-hidden="true">&#8627;</span>' : placaHtml(multa.veiculo_placa, { pequena: true })}<span>${esc(multa.numero_ait || 'Sem numero')}</span></p>
          <p class="truncate text-xs text-slate-500" title="${esc(multa.descricao)}">${detalhe}</p>
        </div>
        <p class="whitespace-nowrap text-sm font-semibold text-slate-900">${formatarMoeda(multa.valor_original)}</p>
        <div class="basis-56 text-right">${selo}</div>
      </div>
      <div class="mt-1 flex flex-wrap gap-x-3">${botoesDe(multa, acoes)}</div>
    </div>`;
}

function blocoHtml(b, acoes) {
  const seloPenalidade = (p) => `<span class="badge-neutro">${STATUS_CURTO[p.status] === 'Nao indicado' ? 'Aplicada a empresa' : esc(STATUS_CURTO[p.status] || p.status)}</span>`;
  const partes = [];
  if (b.origem) partes.push(linhaMulta(b.origem, { filha: false, selo: seloSituacao(b), acoes }));
  else partes.push(`<p class="text-xs text-slate-500">Infracao de origem nao cadastrada${b.penalidades[0].renainf_original ? ` (RENAINF ${esc(b.penalidades[0].renainf_original)})` : ''}</p>`);
  for (const p of b.penalidades) partes.push(linhaMulta(p, { filha: true, selo: b.origem ? seloPenalidade(p) : seloSituacao(b), acoes }));
  partes.push(linhaPendente(b));
  const total = b.situacao === 'gerou_penalidade'
    ? `<p class="mt-2 text-right text-xs text-slate-500">Infracao + penalidade: <strong class="text-slate-900">${formatarMoeda(b.valor_total)}</strong></p>` : '';
  return `<article class="card mb-3 p-3">${partes.join('')}${total}</article>`;
}

function texto(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
}

// acoes(multa) -> [{ label, onClick(multa) }] (as mesmas da lista). Devolve { el, recarregar }.
export function criarBlocosDeMultas({ acoes }) {
  const el = document.createElement('div');
  el.innerHTML = `
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <input type="search" class="input max-w-xs" placeholder="Placa, auto ou motorista..." data-busca />
      <select class="input max-w-xs" data-motorista><option value="">Todos os motoristas</option></select>
    </div>
    <div class="mb-3 flex flex-wrap gap-2" data-filtros></div>
    <p class="mb-2 text-xs text-slate-500" data-resumo></p>
    <div data-blocos><div class="card p-4 text-sm text-slate-500">Carregando...</div></div>
  `;
  const busca = el.querySelector('[data-busca]');
  const seletor = el.querySelector('[data-motorista]');
  const lista = el.querySelector('[data-blocos]');
  const barra = el.querySelector('[data-filtros]');
  const resumo = el.querySelector('[data-resumo]');
  let blocos = [];
  let filtro = 'todas';
  const porId = new Map();

  function desenhar() {
    const termo = texto(busca.value.trim());
    const motorista = seletor.value;
    const base = blocos.filter((b) => {
      if (motorista && String(b.motorista_id) !== motorista) return false;
      if (!termo) return true;
      const multas = [b.origem, ...b.penalidades].filter(Boolean);
      return multas.some((m) => [m.veiculo_placa, m.numero_ait, m.motorista_nome].some((v) => texto(v).includes(termo)));
    });
    barra.innerHTML = FILTROS.map((f) => {
      const n = base.filter(f.aceita).length;
      return `<button type="button" class="${f.chave === filtro ? 'btn-primary' : 'btn-secondary'} btn-sm" aria-pressed="${f.chave === filtro}" data-filtro="${f.chave}">${f.titulo} (${n})</button>`;
    }).join('');
    const visiveis = base.filter(FILTROS.find((f) => f.chave === filtro).aceita);
    const penalidades = visiveis.flatMap((b) => b.penalidades);
    resumo.textContent = penalidades.length
      ? `${visiveis.length} bloco(s) · ${penalidades.length} penalidade(s) por nao identificacao, somando ${formatarMoeda(penalidades.reduce((t, p) => t + p.valor_original, 0))}`
      : `${visiveis.length} bloco(s)`;
    lista.innerHTML = visiveis.map((b) => blocoHtml(b, acoes)).join('') || '<div class="card p-4 text-sm text-slate-500">Nenhuma multa neste filtro.</div>';
  }

  async function recarregar() {
    try {
      const dados = await get('/multas/pares');
      blocos = dados.blocos;
      porId.clear();
      for (const b of blocos) for (const m of [b.origem, ...b.penalidades].filter(Boolean)) porId.set(m.id, m);
      const atual = seletor.value;
      const motoristas = new Map(blocos.filter((b) => b.motorista_id).map((b) => [String(b.motorista_id), b.motorista_nome]));
      seletor.innerHTML = '<option value="">Todos os motoristas</option>' + [...motoristas].sort((a, b) => a[1].localeCompare(b[1])).map(([id, nome]) => `<option value="${id}">${esc(nome)}</option>`).join('');
      seletor.value = motoristas.has(atual) ? atual : '';
      desenhar();
    } catch (err) {
      lista.innerHTML = '<div class="card p-4 text-sm text-danger">Nao foi possivel carregar as multas.</div>';
      mostrarErro(err);
    }
  }

  busca.addEventListener('input', desenhar);
  seletor.addEventListener('change', desenhar);
  el.addEventListener('click', (ev) => {
    const botaoFiltro = ev.target.closest('[data-filtro]');
    if (botaoFiltro) { filtro = botaoFiltro.dataset.filtro; desenhar(); return; }
    const botao = ev.target.closest('[data-acao]');
    if (!botao) return;
    const [id, indice] = botao.dataset.acao.split(':').map(Number);
    const multa = porId.get(id);
    if (multa) acoes(multa)[indice].onClick(multa);
  });
  recarregar();
  return { el, recarregar };
}
