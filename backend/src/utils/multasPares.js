// Pareia cada infracao com a(s) multa(s) por NAO IDENTIFICACAO do condutor que ela gerou e diz em que pe cada uma esta.
// Ligacao: renainf_original da penalidade = renainf da infracao (vem no PDF da notificacao).
//
// Premissa da empresa: o motorista da multa e quem a LEVOU, e o condutor normalmente NAO e indicado ao orgao. Entao toda
// infracao que pede identificacao vai gerar a penalidade, a menos que alguem registre que a indicacao foi enviada.
const { somarDiasIso } = require('./dataHora');

const CODIGO_NAO_IDENTIFICACAO = '5002-0';
// A penalidade vale o dobro da infracao (observado em todos os pares ja cadastrados; Art. 257 par. 8 CTB).
const MULTIPLICADOR_PENALIDADE = 2;
// Nas penalidades que ja chegaram, a notificacao saiu cerca de 3 semanas depois do prazo de indicacao.
const DIAS_ATE_CHEGAR = 21;
// Passado isso sem a penalidade no sistema, ela "ja devia ter chegado" (pode nao ter sido emitida ou ja estar paga).
const DIAS_PARA_ATRASADA = 45;

function ehNaoIdentificacao(m) {
  return m.codigo_infracao === CODIGO_NAO_IDENTIFICACAO || Boolean(m.renainf_original);
}

// Situacao de uma infracao que ainda NAO tem penalidade no sistema.
function situacaoSemPenalidade(m, hoje) {
  if (m.status === 'Cancelada') return 'cancelada';
  if (m.exige_indicacao === 0) return 'sem_indicacao';
  if (m.status === 'CondutorIndicado') return 'indicada';
  if (m.status === 'NaoIndicado') return 'marcada_nao_indicada';
  return somarDiasIso(m.prazo_indicacao, DIAS_PARA_ATRASADA) >= hoje ? 'a_chegar' : 'atrasada';
}

const ESPERA_PENALIDADE = new Set(['a_chegar', 'atrasada']);

function montarBloco(origem, penalidades, hoje) {
  let situacao = 'sem_origem';
  if (origem) situacao = penalidades.length ? 'gerou_penalidade' : situacaoSemPenalidade(origem, hoje);
  const principal = origem || penalidades[0];
  const espera = ESPERA_PENALIDADE.has(situacao);
  return {
    id: principal.id,
    origem,
    penalidades,
    situacao,
    motorista_id: (origem && origem.motorista_id) || (penalidades[0] && penalidades[0].motorista_id) || null,
    motorista_nome: (origem && origem.motorista_nome) || (penalidades[0] && penalidades[0].motorista_nome) || null,
    data_referencia: principal.data_infracao || principal.data_notificacao,
    previsao_chegada: espera ? somarDiasIso(origem.prazo_indicacao, DIAS_ATE_CHEGAR) : null,
    estimativa_penalidade: espera ? origem.valor_original * MULTIPLICADOR_PENALIDADE : null,
    valor_total: (origem ? origem.valor_original : 0) + penalidades.reduce((t, p) => t + p.valor_original, 0),
  };
}

// Ordem: primeiro as penalidades que ainda vao chegar (a mais proxima antes); depois o resto, do mais recente ao mais antigo.
function comparar(a, b) {
  const vai = (x) => (x.situacao === 'a_chegar' ? 0 : 1);
  if (vai(a) !== vai(b)) return vai(a) - vai(b);
  if (vai(a) === 0) return a.previsao_chegada.localeCompare(b.previsao_chegada) || a.id - b.id;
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
