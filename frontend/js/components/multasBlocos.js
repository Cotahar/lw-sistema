import { get } from '../api.js';
import { mostrarErro } from './toast.js';
import { formatarMoeda, formatarDataBr } from '../masks.js';
import { placaHtml } from './placa.js';
import { esc } from '../html.js';

// Visao EM BLOCOS das multas: cada infracao junto com a multa por nao identificacao do condutor que ela gerou (ou a que ainda
// vai chegar: a empresa normalmente nao indica o condutor). Os blocos vem prontos da API (GET /multas/pares); aqui so filtro,
// totais e desenho.

const FILTROS = [
  { chave: 'todas', titulo: 'Todas', aceita: () => true },
  { chave: 'a_chegar', titulo: 'Vai chegar', aceita: (b) => b.situacao === 'a_chegar' },
  { chave: 'chegou', titulo: 'Penalidade chegou', aceita: (b) => b.situacao === 'gerou_penalidade' || b.situacao === 'sem_origem' },
  { chave: 'atrasada', titulo: 'Ja devia ter chegado', aceita: (b) => b.situacao === 'atrasada' },
  { chave: 'nao_gera', titulo: 'Nao gera penalidade', aceita: (b) => ['sem_indicacao', 'indicada', 'cancelada'].includes(b.situacao) },
];

const STATUS_CURTO = { AguardandoIndicacao: 'Em aberto', CondutorIndicado: 'Indicacao enviada', NaoIndicado: 'Aplicada a empresa', Paga: 'Paga', Recorrida: 'Recorrida', Cancelada: 'Cancelada' };

function seloSituacao(b, hoje) {
  switch (b.situacao) {
    case 'gerou_penalidade': return '<span class="badge-critico">Penalidade chegou</span>';
    case 'sem_origem': return '<span class="badge-critico">Nao identificacao</span>';
    case 'a_chegar': return `<span class="badge-atencao">${b.previsao_chegada < hoje ? 'Penalidade a qualquer momento' : `Penalidade por volta de ${formatarDataBr(b.previsao_chegada)}`}</span>`;
    case 'atrasada': return '<span class="badge-neutro">Penalidade ja devia ter chegado</span>';
    case 'indicada': return '<span class="badge-sucesso">Indicacao enviada</span>';
    case 'marcada_nao_indicada': return '<span class="badge-critico">Marcada como nao indicada</span>';
    case 'sem_indicacao': return '<span class="badge-neutro">Nao gera penalidade</span>';
    default: return `<span class="badge-neutro">${STATUS_CURTO[b.origem?.status] || '-'}</span>`;
  }
}

// A infracao que paga a empresa ja pagou tambem aparece como paga, sem perder a situacao da penalidade.
function seloPago(multa) {
  return multa.status === 'Paga' ? ' <span class="badge-sucesso">Paga</span>' : '';
}

function linhaPendente(b) {
  if (b.estimativa_penalidade === null) return '';
  return `
    <div class="mt-2 flex flex-wrap items-center gap-x-3 border-t border-slate-200 pt-2 pl-5 text-xs text-slate-500">
      <span class="min-w-0 flex-1">&#8627; Multa por nao identificacao ainda nao chegou</span>
      <span class="whitespace-nowrap">cerca de ${formatarMoeda(b.estimativa_penalidade)}</span>
    </div>`;
}

// Totais do que esta na tela (motorista/busca): infracoes, penalidades que chegaram, que vao chegar e a soma.
function totais(blocos) {
  const t = { infracoes: [0, 0], chegaram: [0, 0], vao: [0, 0], atrasadas: [0, 0] };
  const somar = (par, valor) => { par[0] += 1; par[1] += valor; };
  for (const b of blocos) {
    if (b.origem && b.situacao !== 'cancelada') somar(t.infracoes, b.origem.valor_original);
    for (const p of b.penalidades) somar(t.chegaram, p.valor_original);
    if (b.situacao === 'a_chegar') somar(t.vao, b.estimativa_penalidade);
    if (b.situacao === 'atrasada') somar(t.atrasadas, b.estimativa_penalidade);
  }
  return t;
}

function totaisHtml(blocos) {
  const t = totais(blocos);
  const cartao = (titulo, valor, detalhe) => `<div class="card p-3"><p class="text-xs font-medium uppercase text-slate-500">${titulo}</p><p class="mt-1 text-lg font-bold text-slate-900">${valor}</p><p class="text-xs text-slate-500">${detalhe}</p></div>`;
  const extra = t.atrasadas[0] ? `<p class="mt-2 text-xs text-slate-500">Fora da soma: ${t.atrasadas[0]} penalidade(s) que ja deviam ter chegado e nao estao no sistema (cerca de ${formatarMoeda(t.atrasadas[1])}).</p>` : '';
  return `<div class="grid grid-cols-2 gap-2 lg:grid-cols-4">
    ${cartao('Infracoes', formatarMoeda(t.infracoes[1]), `${t.infracoes[0]} multa(s)`)}
    ${cartao('Penalidades que chegaram', formatarMoeda(t.chegaram[1]), `${t.chegaram[0]} multa(s)`)}
    ${cartao('Vao chegar', formatarMoeda(t.vao[1]), `${t.vao[0]} multa(s), valor aproximado`)}
    ${cartao('Soma', formatarMoeda(t.infracoes[1] + t.chegaram[1] + t.vao[1]), 'infracoes + penalidades')}
  </div>${extra}`;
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

function blocoHtml(b, acoes, hoje) {
  const seloPenalidade = (p) => `<span class="${p.status === 'Paga' ? 'badge-sucesso' : 'badge-neutro'}">${esc(STATUS_CURTO[p.status] || p.status)}</span>`;
  const partes = [];
  if (b.origem) partes.push(linhaMulta(b.origem, { filha: false, selo: seloSituacao(b, hoje) + seloPago(b.origem), acoes }));
  else partes.push(`<p class="text-xs text-slate-500">Infracao de origem nao cadastrada${b.penalidades[0].renainf_original ? ` (RENAINF ${esc(b.penalidades[0].renainf_original)})` : ''}</p>`);
  for (const p of b.penalidades) partes.push(linhaMulta(p, { filha: true, selo: b.origem ? seloPenalidade(p) : seloSituacao(b, hoje) + seloPago(p), acoes }));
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
    <div class="mb-3" data-totais></div>
    <div class="mb-3 flex flex-wrap gap-2" data-filtros></div>
    <p class="mb-2 text-xs text-slate-500" data-resumo></p>
    <div data-blocos><div class="card p-4 text-sm text-slate-500">Carregando...</div></div>
  `;
  const busca = el.querySelector('[data-busca]');
  const seletor = el.querySelector('[data-motorista]');
  const lista = el.querySelector('[data-blocos]');
  const barra = el.querySelector('[data-filtros]');
  const resumo = el.querySelector('[data-resumo]');
  const areaTotais = el.querySelector('[data-totais]');
  let hoje = '';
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
    areaTotais.innerHTML = totaisHtml(base);
    resumo.textContent = `${visiveis.length} bloco(s)`;
    lista.innerHTML = visiveis.map((b) => blocoHtml(b, acoes, hoje)).join('') || '<div class="card p-4 text-sm text-slate-500">Nenhuma multa neste filtro.</div>';
  }

  async function recarregar() {
    try {
      const dados = await get('/multas/pares');
      blocos = dados.blocos;
      hoje = dados.hoje;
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
