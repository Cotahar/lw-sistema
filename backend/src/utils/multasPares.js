// Pareia cada infracao com a(s) multa(s) por NAO IDENTIFICACAO do condutor que ela gerou e diz em que pe cada uma esta.
// Ligacao: renainf_original da penalidade = renainf da infracao (vem no PDF da notificacao).
const CODIGO_NAO_IDENTIFICACAO = '5002-0';
// A penalidade vale o dobro da infracao (observado em todos os pares ja cadastrados; Art. 257 par. 8 CTB).
const MULTIPLICADOR_PENALIDADE = 2;

function ehNaoIdentificacao(m) {
  return m.codigo_infracao === CODIGO_NAO_IDENTIFICACAO || Boolean(m.renainf_original);
}

function diasAte(prazoIso, hojeIso) {
  return Math.round((new Date(`${prazoIso}T00:00:00Z`) - new Date(`${hojeIso}T00:00:00Z`)) / 86400000);
}

// Situacao de uma infracao que ainda NAO gerou penalidade. "Condutor indicado" no sistema nao prova que a indicacao foi
// enviada ao orgao, por isso o prazo continua aparecendo enquanto esta aberto.
function situacaoSemPenalidade(m, hoje) {
  if (m.status === 'Cancelada') return 'cancelada';
  if (m.exige_indicacao === 0) return 'sem_indicacao';
  if (m.status === 'NaoIndicado') return 'marcada_nao_indicada';
  const indicada = m.status === 'CondutorIndicado';
  if (m.prazo_indicacao && m.prazo_indicacao >= hoje) return indicada ? 'indicado_prazo_aberto' : 'prazo_aberto';
  return indicada ? 'indicado' : 'prazo_vencido';
}

const PRAZO_ABERTO = new Set(['prazo_aberto', 'indicado_prazo_aberto']);
const PODE_GERAR = new Set(['prazo_aberto', 'indicado_prazo_aberto', 'prazo_vencido']);

function montarBloco(origem, penalidades, hoje) {
  let situacao = 'sem_origem';
  if (origem) situacao = penalidades.length ? 'gerou_penalidade' : situacaoSemPenalidade(origem, hoje);
  const principal = origem || penalidades[0];
  return {
    id: principal.id,
    origem,
    penalidades,
    situacao,
    motorista_id: (origem && origem.motorista_id) || (penalidades[0] && penalidades[0].motorista_id) || null,
    motorista_nome: (origem && origem.motorista_nome) || (penalidades[0] && penalidades[0].motorista_nome) || null,
    data_referencia: principal.data_infracao || principal.data_notificacao,
    dias_restantes: origem && PRAZO_ABERTO.has(situacao) ? diasAte(origem.prazo_indicacao, hoje) : null,
    estimativa_penalidade: origem && PODE_GERAR.has(situacao) ? origem.valor_original * MULTIPLICADOR_PENALIDADE : null,
    valor_total: (origem ? origem.valor_original : 0) + penalidades.reduce((t, p) => t + p.valor_original, 0),
  };
}

// Ordem: primeiro o que ainda da para evitar (prazo aberto, o mais proximo antes); depois o resto, do mais recente ao mais antigo.
function comparar(a, b) {
  const aberta = (x) => (PRAZO_ABERTO.has(x.situacao) ? 0 : 1);
  if (aberta(a) !== aberta(b)) return aberta(a) - aberta(b);
  if (aberta(a) === 0) return a.origem.prazo_indicacao.localeCompare(b.origem.prazo_indicacao) || a.id - b.id;
  return String(b.data_referencia || '').localeCompare(String(a.data_referencia || '')) || b.id - a.id;
}

function parearMultas(multas, hoje) {
  const infracoes = multas.filter((m) => !ehNaoIdentificacao(m));
  const porRenainf = new Map(infracoes.filter((m) => m.renainf).map((m) => [m.renainf, m]));
  const penalidadesDe = new Map();
  const soltas = [];
  for (const p of multas.filter(ehNaoIdentificacao)) {
    const origem = p.renainf_original ? porRenainf.get(p.renainf_original) : null;
    if (!origem) { soltas.push(p); continue; }
    if (!penalidadesDe.has(origem.id)) penalidadesDe.set(origem.id, []);
    penalidadesDe.get(origem.id).push(p);
  }
  return [
    ...infracoes.map((m) => montarBloco(m, penalidadesDe.get(m.id) || [], hoje)),
    ...soltas.map((p) => montarBloco(null, [p], hoje)),
  ].sort(comparar);
}

module.exports = { parearMultas, ehNaoIdentificacao, CODIGO_NAO_IDENTIFICACAO };
