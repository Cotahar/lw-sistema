import { get, post, put, del, podeGerenciar } from '../api.js';
import { criarDataTable } from '../components/dataTable.js';
import { criarSearchableSelect } from '../components/searchableSelect.js';
import { abrirModal, fecharModal, confirmarAcao } from '../components/modal.js';
import { mostrarToast, mostrarErro } from '../components/toast.js';
import { formatarMoeda, attachMoedaMaskReais, getMoedaValue, attachDataMask, parseDataBrParaIso, formatarDataBr, attachUppercaseInput } from '../masks.js';

import { ICONE_SUCESSO, ICONE_CRITICO, ICONE_NEUTRO } from '../components/statusIcons.js';
import { esc } from '../html.js';
import { criarAnexos } from '../components/anexos.js';
import { criarBlocosDeMultas } from '../components/multasBlocos.js';

const STATUS_LABEL = {
  AguardandoIndicacao: 'Em aberto',
  CondutorIndicado: 'Indicacao enviada',
  NaoIndicado: 'Nao indicado (dobrou)',
  Paga: 'Paga',
  Recorrida: 'Recorrida',
  Cancelada: 'Cancelada',
};
const STATUS_BADGE = {
  AguardandoIndicacao: 'badge-neutro',
  CondutorIndicado: 'badge-neutro',
  NaoIndicado: 'badge-critico',
  Paga: 'badge-sucesso',
  Recorrida: 'badge-neutro',
  Cancelada: 'badge-neutro',
};
const STATUS_ICONE = {
  AguardandoIndicacao: ICONE_NEUTRO,
  CondutorIndicado: ICONE_NEUTRO,
  NaoIndicado: ICONE_CRITICO,
  Paga: ICONE_SUCESSO,
  Recorrida: ICONE_NEUTRO,
  Cancelada: ICONE_NEUTRO,
};

async function buscarVeiculos(termo) {
  return (await get(`/veiculos${termo ? `?search=${encodeURIComponent(termo)}` : ''}`)).map((v) => ({ value: v.id, label: v.placa }));
}

async function buscarMotoristas(termo) {
  return (await get(`/motoristas${termo ? `?search=${encodeURIComponent(termo)}` : ''}`)).map((m) => ({ value: m.id, label: m.nome }));
}

async function montarFormulario(registro, aoSalvar) {
  const form = document.createElement('form');
  form.className = 'space-y-4';
  form.innerHTML = `
    <div class="grid grid-cols-2 gap-3">
      <div><label class="label">Veiculo *</label><div data-veiculo></div></div>
      <div><label class="label">Motorista (se ja souber)</label><div data-motorista></div></div>
    </div>
    <div class="grid grid-cols-2 gap-3">
      <div><label class="label">Orgao autuador</label><input type="text" name="orgao_autuador" class="input" placeholder="Ex: DETRAN-SP, PRF" /></div>
      <div><label class="label">N. do auto de infracao</label><input type="text" name="numero_ait" class="input" /></div>
    </div>
    <div><label class="label">Descricao da infracao *</label><input type="text" name="descricao" class="input" required placeholder="Ex: Excesso de velocidade" /></div>
    <div class="grid grid-cols-3 gap-3">
      <div><label class="label">Valor original *</label><input type="text" name="valor_original" class="input" required /></div>
      <div><label class="label">Data da infracao</label><input type="text" name="data_infracao" class="input" /></div>
      <div><label class="label">Data da notificacao *</label><input type="text" name="data_notificacao" class="input" required /></div>
    </div>
    <div class="grid grid-cols-2 gap-3">
      <div><label class="label">RENAINF</label><input type="text" name="renainf" class="input" inputmode="numeric" /></div>
      <div><label class="label">RENAINF da multa original</label><input type="text" name="renainf_original" class="input" inputmode="numeric" placeholder="So na multa por nao identificacao" /></div>
    </div>
    <div><label class="label">Observacoes</label><textarea name="observacoes" class="input" rows="2"></textarea></div>
    <p class="text-xs text-slate-500">O prazo de 30 dias pra indicar o condutor (Art. 257 par. 8 CTB) e calculado automaticamente a partir da data de notificacao.</p>
    <p class="hidden text-sm text-danger" data-erro></p>
    <div class="flex justify-end gap-2 pt-2"><button type="submit" class="btn-primary">${registro ? 'Salvar alteracoes' : 'Cadastrar'}</button></div>
  `;

  const veiculoSelect = criarSearchableSelect({ buscar: buscarVeiculos, placeholder: 'Pesquisar placa...', valorInicial: registro?.veiculo_id ?? null, labelInicial: registro?.veiculo_placa || '' });
  form.querySelector('[data-veiculo]').appendChild(veiculoSelect.el);
  const motoristaSelect = criarSearchableSelect({ buscar: buscarMotoristas, placeholder: 'Pesquisar motorista...', valorInicial: registro?.motorista_id ?? null, labelInicial: registro?.motorista_nome || '' });
  form.querySelector('[data-motorista]').appendChild(motoristaSelect.el);

  attachMoedaMaskReais(form.valor_original, registro?.valor_original || 0);
  attachDataMask(form.data_infracao, registro?.data_infracao);
  attachDataMask(form.data_notificacao, registro?.data_notificacao);
  attachUppercaseInput(form.orgao_autuador);
  attachUppercaseInput(form.numero_ait);
  attachUppercaseInput(form.descricao);
  attachUppercaseInput(form.observacoes);
  if (registro) {
    form.orgao_autuador.value = registro.orgao_autuador || '';
    form.numero_ait.value = registro.numero_ait || '';
    form.descricao.value = registro.descricao || '';
    form.observacoes.value = registro.observacoes || '';
    form.renainf.value = registro.renainf || '';
    form.renainf_original.value = registro.renainf_original || '';
  }

  const erro = form.querySelector('[data-erro]');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    erro.classList.add('hidden');
    const veiculo_id = veiculoSelect.getValue();
    if (!veiculo_id) { erro.textContent = 'Selecione o veiculo.'; erro.classList.remove('hidden'); return; }
    const data_notificacao = parseDataBrParaIso(form.data_notificacao.value);
    if (!data_notificacao) { erro.textContent = 'Informe uma data de notificacao valida.'; erro.classList.remove('hidden'); return; }
    try {
      await aoSalvar({
        veiculo_id,
        motorista_id: motoristaSelect.getValue() || null,
        orgao_autuador: form.orgao_autuador.value || null,
        numero_ait: form.numero_ait.value || null,
        descricao: form.descricao.value,
        valor_original: getMoedaValue(form.valor_original),
        data_infracao: form.data_infracao.value ? parseDataBrParaIso(form.data_infracao.value) : null,
        data_notificacao,
        observacoes: form.observacoes.value || null,
        renainf: form.renainf.value.trim() || null,
        renainf_original: form.renainf_original.value.trim() || null,
      });
    } catch (err) {
      erro.textContent = err.message;
      erro.classList.remove('hidden');
    }
  });
  return form;
}

async function abrirFormulario(registro, recarregar) {
  const form = await montarFormulario(registro, async (valores) => {
    if (registro) await put(`/multas/${registro.id}`, valores);
    else await post('/multas', valores);
    fecharModal();
    mostrarToast(registro ? 'Multa atualizada.' : 'Multa cadastrada.');
    recarregar();
  });
  abrirModal({ titulo: registro ? 'Editar multa' : 'Nova multa', conteudo: form, largura: 'max-w-2xl' });
}

// indicacao = false: so define QUEM levou a multa (nao muda o status). indicacao = true: registra que a indicacao foi enviada.
async function abrirMotorista(registro, recarregar, { indicacao = false } = {}) {
  const titulo = indicacao ? 'Registrar indicacao enviada' : 'Definir motorista';
  const corpo = document.createElement('div');
  corpo.className = 'space-y-4';
  corpo.innerHTML = `
    <div><label class="label">Motorista *</label><div data-motorista></div></div>
    <p class="hidden text-xs text-slate-500" data-sugestao></p>
    <p class="hidden text-sm text-danger" data-erro></p>
    <p class="text-xs text-slate-500">${indicacao ? 'Use so quando a indicacao do condutor foi enviada ao orgao: a multa deixa de esperar a penalidade por nao identificacao.' : 'Quem levou a multa. Nao registra indicacao ao orgao.'}</p>
    <div class="flex justify-end gap-2 pt-2"><button type="button" class="btn-primary" data-salvar>${titulo}</button></div>
  `;
  const motoristaSelect = criarSearchableSelect({ buscar: buscarMotoristas, placeholder: 'Pesquisar motorista...', valorInicial: registro.motorista_id ?? null, labelInicial: registro.motorista_nome || '' });
  corpo.querySelector('[data-motorista]').appendChild(motoristaSelect.el);
  const overlay = abrirModal({ titulo: `${titulo} - ${registro.veiculo_placa}`, conteudo: corpo });

  // Sugestao inteligente (nunca um filtro rigido): so um motorista por placa
  // a cada periodo, entao a viagem que cobria a data da infracao ja diz quem
  // provavelmente era o condutor - so pre-preenche quando ainda nao ha
  // condutor indicado, e o operador sempre pode trocar na busca normal.
  if (!registro.motorista_id) {
    const dataReferencia = registro.data_infracao || registro.data_notificacao;
    if (dataReferencia) {
      try {
        const sugestao = await get(`/veiculos/${registro.veiculo_id}/motorista-do-periodo?data=${dataReferencia}`);
        if (sugestao) {
          motoristaSelect.setValue(sugestao.motorista_id, sugestao.motorista_nome);
          const sugestaoEl = overlay.querySelector('[data-sugestao]');
          sugestaoEl.textContent = `Sugestao: ${sugestao.motorista_nome} (motorista da viagem deste veiculo na data da infracao - confira antes de confirmar).`;
          sugestaoEl.classList.remove('hidden');
        }
      } catch {
        // Sugestao e so uma conveniencia - sem ela o operador so busca na mao.
      }
    }
  }

  overlay.querySelector('[data-salvar]').addEventListener('click', async () => {
    const erroEl = overlay.querySelector('[data-erro]');
    erroEl.classList.add('hidden');
    const motorista_id = motoristaSelect.getValue();
    if (!motorista_id) { erroEl.textContent = 'Selecione o motorista.'; erroEl.classList.remove('hidden'); return; }
    try {
      await post(`/multas/${registro.id}/${indicacao ? 'indicar-condutor' : 'motorista'}`, { motorista_id });
      fecharModal();
      mostrarToast(indicacao ? 'Indicacao registrada.' : 'Motorista definido.');
      recarregar();
    } catch (err) {
      erroEl.textContent = err.message;
      erroEl.classList.remove('hidden');
    }
  });
}

async function desfazerIndicacao(registro, recarregar) {
  const ok = await confirmarAcao({ titulo: 'Desfazer indicacao', mensagem: `A multa do veiculo ${esc(registro.veiculo_placa)} volta a ficar em aberto (o motorista continua). Confirma?`, textoConfirmar: 'Desfazer', perigo: false });
  if (!ok) return;
  try {
    await post(`/multas/${registro.id}/status`, { status: 'AguardandoIndicacao' });
    mostrarToast('Indicacao desfeita.');
    recarregar();
  } catch (err) {
    mostrarErro(err);
  }
}

async function marcarNaoIndicado(registro, recarregar) {
  const ok = await confirmarAcao({
    titulo: 'Marcar como nao indicado',
    mensagem: `O prazo pra indicar o condutor desta multa (${esc(registro.veiculo_placa)}) vai ser marcado como vencido. O valor dobra automaticamente (Art. 257 par. 8 CTB): de ${formatarMoeda(registro.valor_original)} para ${formatarMoeda(registro.valor_original * 2)}. Como a empresa passa a pagar, o valor entra como <strong>custo da placa</strong> (DRE) e cria uma <strong>conta a pagar</strong>. <br><br><strong>Atencao:</strong> se a penalidade por nao identificacao chega como outra multa (como as importadas do Senatran), NAO use esta opcao, para o custo nao contar duas vezes: marque a infracao e a penalidade como pagas. Confirma?`,
    textoConfirmar: 'Confirmar',
  });
  if (!ok) return;
  try {
    await post(`/multas/${registro.id}/status`, { status: 'NaoIndicado' });
    mostrarToast('Multa marcada como nao indicada.');
    recarregar();
  } catch (err) {
    mostrarErro(err);
  }
}

async function marcarPaga(registro, recarregar) {
  const ok = await confirmarAcao({ titulo: 'Marcar como paga', mensagem: `Confirma que a multa do veiculo ${esc(registro.veiculo_placa)} foi paga pela empresa? Ela entra como <strong>custo da placa</strong> (DRE) e gera uma <strong>conta a pagar</strong> para registrar o pagamento (se ainda nao existir).`, textoConfirmar: 'Confirmar' });
  if (!ok) return;
  try {
    await post(`/multas/${registro.id}/status`, { status: 'Paga' });
    mostrarToast('Multa marcada como paga.');
    recarregar();
  } catch (err) {
    mostrarErro(err);
  }
}

async function verNotificacao(registro) {
  try {
    const texto = await get(`/multas/${registro.id}/notificacao-condutor`);
    const corpo = document.createElement('div');
    corpo.innerHTML = `
      <textarea readonly class="input h-64 font-mono text-sm">${texto}</textarea>
      <div class="mt-3 flex justify-end gap-2">
        <button type="button" class="btn-secondary" data-copiar>Copiar texto</button>
      </div>
    `;
    const overlay = abrirModal({ titulo: `Notificacao - ${registro.veiculo_placa}`, conteudo: corpo, largura: 'max-w-xl' });
    overlay.querySelector('[data-copiar]').addEventListener('click', async () => {
      await navigator.clipboard.writeText(texto);
      mostrarToast('Texto copiado.');
    });
  } catch (err) {
    mostrarErro(err);
  }
}

function linhaDetalhe(rotulo, valor) {
  const v = valor === null || valor === undefined || valor === '' ? '-' : valor;
  return `<div><dt class="text-xs text-slate-500">${rotulo}</dt><dd class="text-sm text-slate-900">${v}</dd></div>`;
}

// No detalhe, mostra o par: a penalidade que a infracao gerou, ou a infracao que gerou a penalidade.
async function mostrarMultasLigadas(destino, registro, gerenciar) {
  try {
    const { blocos } = await get('/multas/pares');
    const bloco = blocos.find((b) => [b.origem, ...b.penalidades].some((m) => m && m.id === registro.id));
    if (!bloco) return;
    const outras = [bloco.origem, ...bloco.penalidades].filter((m) => m && m.id !== registro.id);
    if (!outras.length) return;
    const titulo = bloco.origem && bloco.origem.id === registro.id ? 'Penalidade por nao identificacao gerada' : 'Infracao que gerou esta penalidade';
    destino.innerHTML = `<div class="rounded-lg border border-slate-200 px-3 py-2"><p class="text-xs text-slate-500">${titulo}</p>${outras.map((m) => `<button type="button" class="block text-sm font-medium text-accent-fg hover:underline" data-abrir="${m.id}">${esc(m.numero_ait || 'Sem numero')} &middot; ${m.data_infracao ? formatarDataBr(m.data_infracao) : '-'} &middot; ${formatarMoeda(m.valor_original)}</button>`).join('')}</div>`;
    destino.addEventListener('click', (ev) => {
      const alvo = ev.target.closest('[data-abrir]');
      if (alvo) abrirDetalhes(outras.find((m) => m.id === Number(alvo.dataset.abrir)), gerenciar);
    });
  } catch {
    // o par e so um atalho: sem ele o detalhe continua completo
  }
}

// Detalhes da multa: dados do auto (como constam na notificacao) + anexos (PDF da notificacao de autuacao/penalidade, fotos).
function abrirDetalhes(registro, gerenciar) {
  const corpo = document.createElement('div');
  corpo.className = 'space-y-5';
  const codigoInfracao = registro.codigo_infracao ? esc(registro.codigo_infracao) : null;
  corpo.innerHTML = `
    <dl class="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      ${linhaDetalhe('Veiculo', esc(registro.veiculo_placa))}
      ${linhaDetalhe('Motorista', registro.condutor_origem === 'DadosAntigos' && registro.motorista_nome ? `<span class="font-semibold text-warning">${esc(registro.motorista_nome)}</span> <span class="badge-atencao ml-1">dados antigos</span>` : esc(registro.motorista_nome))}
      ${linhaDetalhe('Status', statusHtml(registro))}
      ${linhaDetalhe('Orgao autuador', esc([registro.codigo_orgao, registro.orgao_autuador].filter(Boolean).join(' - ')))}
      ${linhaDetalhe('N. do auto (AIT)', esc(registro.numero_ait))}
      ${linhaDetalhe('Codigo da infracao', codigoInfracao)}
      ${linhaDetalhe('RENAINF', esc(registro.renainf))}
      ${linhaDetalhe('Data da infracao', registro.data_infracao ? formatarDataBr(registro.data_infracao) : null)}
      ${linhaDetalhe('Data da notificacao', formatarDataBr(registro.data_notificacao))}
      ${linhaDetalhe('Prazo da notificacao', formatarDataBr(registro.prazo_indicacao))}
      ${linhaDetalhe('Valor', formatarMoeda(registro.status === 'NaoIndicado' && registro.valor_nao_indicacao ? registro.valor_nao_indicacao : registro.valor_original))}
    </dl>
    ${registro.condutor_origem === 'DadosAntigos' && registro.motorista_nome ? `<div class="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-text"><strong>Motorista sugerido por dados antigos</strong> (nao veio de viagem do Frottex): ${esc(registro.condutor_fonte || '')}<br><span class="text-xs">Confira e use "Definir motorista" para confirmar - a marca some ao confirmar.</span></div>` : ''}
    <dl class="space-y-3">
      ${linhaDetalhe('Infracao', esc(registro.descricao))}
      ${linhaDetalhe('Local', esc(registro.local_infracao))}
      ${linhaDetalhe('Observacoes', esc(registro.observacoes))}
    </dl>
    <div data-ligadas></div>
    <div data-anexos></div>
  `;
  mostrarMultasLigadas(corpo.querySelector('[data-ligadas]'), registro, gerenciar);
  corpo.querySelector('[data-anexos]').appendChild(criarAnexos({ entidadeTipo: 'Multa', entidadeId: registro.id, podeGerenciar: gerenciar }).el);
  abrirModal({ titulo: `Multa - ${registro.veiculo_placa}`, conteudo: corpo, largura: 'max-w-3xl' });
}

// Acoes de uma multa (as mesmas na lista e nos blocos).
function acoesDaMulta(r, gerenciar, recarregar) {
  const acoes = [{ label: 'Detalhes', onClick: (reg) => abrirDetalhes(reg, gerenciar) }];
  if (!gerenciar) return acoes;
  acoes.push({ label: 'Definir motorista', onClick: (reg) => abrirMotorista(reg, recarregar) });
  const ehPenalidade = r.codigo_infracao === '5002-0' || Boolean(r.renainf_original);
  if (r.status === 'AguardandoIndicacao' && !ehPenalidade && !r.penalidade_id && r.exige_indicacao !== 0) {
    acoes.push({ label: 'Registrar indicacao enviada', onClick: (reg) => abrirMotorista(reg, recarregar, { indicacao: true }) });
  }
  if (r.status === 'CondutorIndicado') {
    acoes.push({ label: 'Desfazer indicacao', onClick: (reg) => desfazerIndicacao(reg, recarregar) });
  }
  // a infracao que ja gerou a multa de nao identificacao nao precisa (nem deve) ser dobrada de novo aqui
  if (r.status === 'AguardandoIndicacao' && !r.penalidade_id && r.exige_indicacao !== 0) {
    acoes.push({ label: 'Marcar nao indicado', onClick: (reg) => marcarNaoIndicado(reg, recarregar) });
  }
  if (r.motorista_nome) {
    acoes.push({ label: 'Notificacao', onClick: verNotificacao });
  }
  if (r.status !== 'Paga' && r.status !== 'Cancelada') {
    acoes.push({ label: 'Marcar paga', onClick: (reg) => marcarPaga(reg, recarregar) });
  }
  return acoes;
}

function statusHtml(r) {
  // a propria multa por nao identificacao ja nasce "aplicada a empresa"
  const rotulo = r.codigo_infracao === '5002-0' && r.status === 'NaoIndicado' ? 'Penalidade aplicada' : (STATUS_LABEL[r.status] || r.status);
  const selo = `<span class="${STATUS_BADGE[r.status] || 'badge-neutro'}">${STATUS_ICONE[r.status] || ''}${rotulo}</span>`;
  if (!r.penalidade_id) return selo;
  const gerou = `<span class="badge-critico">${ICONE_CRITICO}Gerou nao identificacao</span>`;
  // "Condutor indicado"/"aguardando" nao vale mais quando a penalidade ja chegou
  return r.status === 'CondutorIndicado' || r.status === 'AguardandoIndicacao' ? gerou : `${selo} ${gerou}`;
}

function criarLista(gerenciar) {
  const tabela = criarDataTable({
    colunas: [
      { chave: 'veiculo_placa', titulo: 'Veiculo' },
      { chave: 'motorista_nome', titulo: 'Motorista', render: (r) => (r.condutor_origem === 'DadosAntigos' && r.motorista_nome
        ? `<span class="font-semibold text-warning" title="${esc(r.condutor_fonte || 'Sugerido a partir de dados antigos')}">${esc(r.motorista_nome)}</span> <span class="badge-atencao ml-1" title="${esc(r.condutor_fonte || '')}">dados antigos</span>`
        : esc(r.motorista_nome || '-')) },
      { chave: 'descricao', titulo: 'Infracao', truncar: true },
      { chave: 'valor_original', titulo: 'Valor', render: (r) => formatarMoeda(r.status === 'NaoIndicado' && r.valor_nao_indicacao ? r.valor_nao_indicacao : r.valor_original) },
      { chave: 'prazo_indicacao', titulo: 'Prazo notificacao', render: (r) => formatarDataBr(r.prazo_indicacao) },
      { chave: 'status', titulo: 'Status', render: statusHtml },
    ],
    buscarDados: () => get('/multas'),
    onNovo: gerenciar ? () => abrirFormulario(null, tabela.recarregar) : undefined,
    onEditar: gerenciar ? (r) => abrirFormulario(r, tabela.recarregar) : undefined,
    onExcluir: gerenciar ? (r) => del(`/multas/${r.id}`) : undefined,
    onExcluirLote: gerenciar ? (ids) => post('/multas/batch-delete', { ids }) : undefined,
    acoesExtras: (r) => acoesDaMulta(r, gerenciar, tabela.recarregar),
    tituloNovo: 'Multa',
    vazio: 'Nenhuma multa lancada.',
  });
  return tabela;
}

function criarBlocos(gerenciar) {
  const visao = criarBlocosDeMultas({
    acoes: (r) => {
      const recarregar = () => visao.recarregar();
      const acoes = acoesDaMulta(r, gerenciar, recarregar);
      if (gerenciar) acoes.push({ label: 'Editar', onClick: (reg) => abrirFormulario(reg, recarregar) });
      return acoes;
    },
  });
  return visao;
}

const CHAVE_VISAO = 'frottex_multas_visao';

export async function render(container) {
  const gerenciar = podeGerenciar('multas');
  container.innerHTML = `
    <h1 class="mb-1 text-xl font-bold text-slate-900">Multas de Transito</h1>
    <p class="mb-4 text-sm text-slate-500">O motorista e quem levou a multa. Sem indicacao do condutor ao orgao, cada infracao que pede identificacao gera uma segunda multa, no dobro do valor, que costuma chegar cerca de 3 semanas depois do prazo da notificacao.</p>
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div class="flex gap-2" role="group" aria-label="Forma de ver">
        <button type="button" data-visao="blocos">Em blocos</button>
        <button type="button" data-visao="lista">Lista</button>
      </div>
      ${gerenciar ? '<button type="button" class="btn-primary btn-sm" data-nova>+ Multa</button>' : ''}
    </div>
    <div data-conteudo></div>
  `;
  const conteudo = container.querySelector('[data-conteudo]');
  const nova = container.querySelector('[data-nova]');
  let atual = null;

  function mostrar(qual) {
    try { localStorage.setItem(CHAVE_VISAO, qual); } catch { /* sem armazenamento: so nao lembra a escolha */ }
    container.querySelectorAll('[data-visao]').forEach((b) => {
      b.className = `${b.dataset.visao === qual ? 'btn-primary' : 'btn-secondary'} btn-sm`;
      b.setAttribute('aria-pressed', b.dataset.visao === qual);
    });
    atual = qual === 'lista' ? criarLista(gerenciar) : criarBlocos(gerenciar);
    conteudo.replaceChildren(atual.el);
    // a lista ja tem o proprio botao de nova multa
    if (nova) nova.classList.toggle('hidden', qual === 'lista');
  }

  container.querySelectorAll('[data-visao]').forEach((b) => b.addEventListener('click', () => mostrar(b.dataset.visao)));
  if (nova) nova.addEventListener('click', () => abrirFormulario(null, () => atual.recarregar()));
  let inicial = 'blocos';
  try { if (localStorage.getItem(CHAVE_VISAO) === 'lista') inicial = 'lista'; } catch { /* padrao */ }
  mostrar(inicial);
}
