const express = require('express');
const db = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { requerAcessoModulo } = require('../middleware/auth');
const { exigirEmpresaEspecifica } = require('../middleware/empresa');
const { registrarAuditoria } = require('../utils/audit');
const { withTransaction } = require('../utils/transaction');
const { hojeIsoBrasilia, somarDiasIso } = require('../utils/dataHora');
const { buscarCentroCustoDoVeiculo } = require('../utils/conjuntoHelper');
const { criarDespesaVinculada, removerDespesaVinculada } = require('../utils/custoVinculadoHelper');
const { removerAnexosDaEntidade } = require('../utils/anexosHelper');
const { parearMultas } = require('../utils/multasPares');

const router = express.Router();

const PRAZO_INDICACAO_DIAS = 30; // art. 257 par. 8 CTB


function diasRestantes(prazoIso) {
  const hoje = new Date(`${hojeIsoBrasilia()}T00:00:00Z`);
  const prazo = new Date(`${prazoIso}T00:00:00Z`);
  return Math.round((prazo - hoje) / 86400000);
}

// null/'' limpa o motorista; qualquer outro valor precisa ser um motorista da empresa.
function validarMotorista(req, motoristaId) {
  if (motoristaId === null || motoristaId === '' || motoristaId === undefined) return null;
  const m = db.prepare('SELECT id FROM motoristas WHERE id = ? AND empresa_id = ?').get(motoristaId, req.empresaId);
  if (!m) throw new ApiError(400, 'Motorista nao encontrado nesta empresa.');
  return m.id;
}

function comDiasRestantes(multa) {
  return { ...multa, dias_restantes: multa.status === 'AguardandoIndicacao' ? diasRestantes(multa.prazo_indicacao) : null };
}

const SELECT_LISTA = `
  SELECT m.*, v.placa AS veiculo_placa, mo.nome AS motorista_nome,
    (SELECT n.id FROM multas n WHERE n.empresa_id = m.empresa_id AND n.renainf_original = m.renainf AND n.id <> m.id LIMIT 1) AS penalidade_id
  FROM multas m
  JOIN veiculos v ON v.id = m.veiculo_id
  LEFT JOIN motoristas mo ON mo.id = m.motorista_id
`;

router.get('/', requerAcessoModulo('multas', 'Visualizar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const { status, veiculo_id, motorista_id } = req.query;
  const condicoes = ['m.empresa_id = ?'];
  const params = [req.empresaId];
  if (status) { condicoes.push('m.status = ?'); params.push(status); }
  if (veiculo_id) { condicoes.push('m.veiculo_id = ?'); params.push(veiculo_id); }
  if (motorista_id) { condicoes.push('m.motorista_id = ?'); params.push(motorista_id); }
  const where = `WHERE ${condicoes.join(' AND ')}`;
  const linhas = db.prepare(`${SELECT_LISTA} ${where} ORDER BY m.prazo_indicacao`).all(...params);
  res.json(linhas.map(comDiasRestantes));
}));

// Visao em blocos: cada infracao com a(s) multa(s) por nao identificacao que gerou (ver utils/multasPares.js).
router.get('/pares', requerAcessoModulo('multas', 'Visualizar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const linhas = db.prepare(`${SELECT_LISTA} WHERE m.empresa_id = ?`).all(req.empresaId).map(comDiasRestantes);
  const hoje = hojeIsoBrasilia();
  res.json({ hoje, blocos: parearMultas(linhas, hoje) });
}));

router.get('/:id', requerAcessoModulo('multas', 'Visualizar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const multa = db.prepare(`${SELECT_LISTA} WHERE m.id = ? AND m.empresa_id = ?`).get(req.params.id, req.empresaId);
  if (!multa) throw new ApiError(404, 'Multa nao encontrada.');
  res.json(comDiasRestantes(multa));
}));

router.post('/', requerAcessoModulo('multas', 'Gerenciar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const {
    veiculo_id, motorista_id, orgao_autuador, numero_ait, descricao,
    valor_original, data_infracao, data_notificacao, observacoes,
    codigo_orgao, codigo_infracao, renainf, local_infracao, renainf_original,
  } = req.body;
  if (!veiculo_id || !descricao || !valor_original || !data_notificacao) {
    throw new ApiError(400, 'Preencha veiculo_id, descricao, valor_original e data_notificacao.');
  }

  const veiculo = db.prepare('SELECT id FROM veiculos WHERE id = ? AND empresa_id = ?').get(veiculo_id, req.empresaId);
  if (!veiculo) throw new ApiError(400, 'Veiculo nao encontrado nesta empresa.');
  if (motorista_id) {
    const motorista = db.prepare('SELECT id FROM motoristas WHERE id = ? AND empresa_id = ?').get(motorista_id, req.empresaId);
    if (!motorista) throw new ApiError(400, 'Motorista nao encontrado nesta empresa.');
  }

  const prazoIndicacao = somarDiasIso(data_notificacao, PRAZO_INDICACAO_DIAS);
  const info = db.prepare(`
    INSERT INTO multas (
      empresa_id, veiculo_id, motorista_id, orgao_autuador, numero_ait, descricao,
      valor_original, data_infracao, data_notificacao, prazo_indicacao, status, condutor_indicado_em, observacoes, criado_por,
      codigo_orgao, codigo_infracao, renainf, local_infracao, renainf_original
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.empresaId, veiculo_id, motorista_id || null, orgao_autuador ? orgao_autuador.toUpperCase() : null, numero_ait ? numero_ait.toUpperCase() : null, descricao.toUpperCase(),
    valor_original, data_infracao || null, data_notificacao, prazoIndicacao,
    // informar o motorista (quem levou a multa) NAO e indicar o condutor ao orgao: isso so em /:id/indicar-condutor
    'AguardandoIndicacao', null,
    observacoes ? observacoes.toUpperCase() : null, req.usuario.id,
    codigo_orgao || null, codigo_infracao || null, renainf || null, local_infracao ? String(local_infracao).toUpperCase() : null,
    renainf_original ? String(renainf_original).trim() || null : null,
  );
  const multa = db.prepare(`${SELECT_LISTA} WHERE m.id = ?`).get(info.lastInsertRowid);
  registrarAuditoria({ usuarioId: req.usuario.id, empresaId: req.empresaId, tabela: 'multas', registroId: multa.id, acao: 'INSERT', depois: multa });
  res.status(201).json(comDiasRestantes(multa));
}));

router.put('/:id', requerAcessoModulo('multas', 'Gerenciar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const antes = db.prepare('SELECT * FROM multas WHERE id = ? AND empresa_id = ?').get(req.params.id, req.empresaId);
  if (!antes) throw new ApiError(404, 'Multa nao encontrada.');

  const campos = ['orgao_autuador', 'numero_ait', 'descricao', 'valor_original', 'data_infracao', 'data_notificacao', 'observacoes', 'codigo_orgao', 'codigo_infracao', 'renainf', 'local_infracao', 'renainf_original'];
  const camposTexto = ['orgao_autuador', 'numero_ait', 'descricao', 'observacoes', 'local_infracao'];
  const sets = [];
  const valores = [];
  for (const campo of campos) {
    if (req.body[campo] !== undefined) {
      sets.push(`${campo} = ?`);
      valores.push(camposTexto.includes(campo) && req.body[campo] ? String(req.body[campo]).toUpperCase() : req.body[campo]);
    }
  }
  if (req.body.motorista_id !== undefined) {
    const motoristaId = validarMotorista(req, req.body.motorista_id);
    if (motoristaId !== antes.motorista_id) {
      sets.push('motorista_id = ?', 'condutor_origem = NULL', 'condutor_fonte = NULL');
      valores.push(motoristaId);
    } else if (!sets.length) {
      sets.push('motorista_id = ?'); valores.push(motoristaId);
    }
  }
  if (!sets.length) throw new ApiError(400, 'Nenhum campo valido informado.');
  if (req.body.valor_original !== undefined && req.body.valor_original !== antes.valor_original && antes.despesa_fixa_id) {
    throw new ApiError(400, 'Esta multa ja virou custo (despesa e conta a pagar): para mudar o valor, volte o status para Aguardando indicacao e marque de novo.');
  }
  if (req.body.data_notificacao !== undefined && req.body.data_notificacao !== antes.data_notificacao) {
    sets.push('prazo_indicacao = ?');
    valores.push(somarDiasIso(req.body.data_notificacao, PRAZO_INDICACAO_DIAS));
  }
  sets.push("atualizado_em = datetime('now', '-3 hours')");

  db.prepare(`UPDATE multas SET ${sets.join(', ')} WHERE id = ?`).run(...valores, req.params.id);
  const depois = db.prepare(`${SELECT_LISTA} WHERE m.id = ?`).get(req.params.id);
  registrarAuditoria({ usuarioId: req.usuario.id, empresaId: req.empresaId, tabela: 'multas', registroId: depois.id, acao: 'UPDATE', antes, depois });
  res.json(comDiasRestantes(depois));
}));

// Motorista = quem levou a multa. Nao muda o status: nada foi enviado ao orgao.
router.post('/:id/motorista', requerAcessoModulo('multas', 'Gerenciar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const antes = db.prepare('SELECT * FROM multas WHERE id = ? AND empresa_id = ?').get(req.params.id, req.empresaId);
  if (!antes) throw new ApiError(404, 'Multa nao encontrada.');
  const motoristaId = validarMotorista(req, req.body.motorista_id);
  db.prepare("UPDATE multas SET motorista_id = ?, condutor_origem = NULL, condutor_fonte = NULL, atualizado_em = datetime('now', '-3 hours') WHERE id = ?")
    .run(motoristaId, req.params.id);
  const depois = db.prepare(`${SELECT_LISTA} WHERE m.id = ?`).get(req.params.id);
  registrarAuditoria({ usuarioId: req.usuario.id, empresaId: req.empresaId, tabela: 'multas', registroId: depois.id, acao: 'UPDATE', antes, depois });
  res.json(comDiasRestantes(depois));
}));

// Registrar que a indicacao do condutor foi ENVIADA ao orgao (a excecao; evita a penalidade por nao identificacao).
router.post('/:id/indicar-condutor', requerAcessoModulo('multas', 'Gerenciar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const { motorista_id } = req.body;
  if (!motorista_id) throw new ApiError(400, 'Informe motorista_id.');
  const antes = db.prepare('SELECT * FROM multas WHERE id = ? AND empresa_id = ?').get(req.params.id, req.empresaId);
  if (!antes) throw new ApiError(404, 'Multa nao encontrada.');
  const motorista = db.prepare('SELECT id FROM motoristas WHERE id = ? AND empresa_id = ?').get(motorista_id, req.empresaId);
  if (!motorista) throw new ApiError(400, 'Motorista nao encontrado nesta empresa.');

  db.prepare(`
    UPDATE multas SET motorista_id = ?, condutor_indicado_em = datetime('now', '-3 hours'), status = 'CondutorIndicado', condutor_origem = NULL, condutor_fonte = NULL, atualizado_em = datetime('now', '-3 hours')
    WHERE id = ?
  `).run(motorista_id, req.params.id);
  const depois = db.prepare(`${SELECT_LISTA} WHERE m.id = ?`).get(req.params.id);
  registrarAuditoria({ usuarioId: req.usuario.id, empresaId: req.empresaId, tabela: 'multas', registroId: depois.id, acao: 'UPDATE', antes, depois });
  res.json(comDiasRestantes(depois));
}));

const STATUS_VALIDOS = ['AguardandoIndicacao', 'CondutorIndicado', 'NaoIndicado', 'Paga', 'Recorrida', 'Cancelada'];
// A multa vira CUSTO da placa (DRE) quando a empresa assume o pagamento: condutor nao indicado (valor em
// dobro) ou multa paga. Condutor indicado, recorrida e cancelada nao custam nada para a empresa.
const STATUS_COM_CUSTO = ['NaoIndicado', 'Paga'];

function categoriaMultaId() {
  const existente = db.prepare("SELECT id FROM categorias_despesa WHERE nome = 'MULTA'").get();
  if (existente) return existente.id;
  return db.prepare("INSERT INTO categorias_despesa (nome) VALUES ('MULTA')").run().lastInsertRowid;
}

// Mantem o custo da multa (despesa fixa no centro de custo da placa + conta a pagar) de acordo com o status.
// Roda dentro da transacao da troca de status.
function sincronizarCustoDaMulta(req, multa, novoStatus, valorCusto) {
  const temCusto = multa.despesa_fixa_id && db.prepare('SELECT id FROM despesas_fixas WHERE id = ?').get(multa.despesa_fixa_id);
  if (!STATUS_COM_CUSTO.includes(novoStatus)) {
    if (temCusto) removerDespesaVinculada({ empresaId: req.empresaId, usuarioId: req.usuario.id, despesaFixaId: multa.despesa_fixa_id });
    return null;
  }
  if (temCusto) return multa.despesa_fixa_id;
  const centro = buscarCentroCustoDoVeiculo(multa.veiculo_id);
  if (!centro) throw new ApiError(400, 'O veiculo da multa nao tem centro de custo.');
  const veiculo = db.prepare('SELECT placa FROM veiculos WHERE id = ?').get(multa.veiculo_id);
  const { despesa } = criarDespesaVinculada({
    empresaId: req.empresaId, usuarioId: req.usuario.id, centroCustoId: centro.id, categoriaId: categoriaMultaId(), valor: valorCusto, data: hojeIsoBrasilia(),
    descricao: `MULTA ${veiculo ? veiculo.placa : ''} - ${multa.descricao}${multa.numero_ait ? ` - AIT ${multa.numero_ait}` : ''}`,
    conta: { vencimento: hojeIsoBrasilia(), documento: multa.numero_ait || null, observacao: `MULTA #${multa.id}${novoStatus === 'NaoIndicado' ? ' - CONDUTOR NAO INDICADO (VALOR EM DOBRO)' : ''}` },
  });
  return despesa.id;
}

router.post('/:id/status', requerAcessoModulo('multas', 'Gerenciar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!STATUS_VALIDOS.includes(status)) throw new ApiError(400, `Status invalido. Use um de: ${STATUS_VALIDOS.join(', ')}`);
  const antes = db.prepare('SELECT * FROM multas WHERE id = ? AND empresa_id = ?').get(req.params.id, req.empresaId);
  if (!antes) throw new ApiError(404, 'Multa nao encontrada.');

  // Nao indicar o condutor a tempo dobra o valor da multa (art. 257 par. 8 CTB) -
  // calculado aqui, nao editavel manualmente, pra nao divergir da regra legal.
  const valorNaoIndicacao = status === 'NaoIndicado' ? antes.valor_original * 2 : antes.valor_nao_indicacao;
  // Valor que a empresa paga: o dobro se o condutor nao foi indicado, senao o valor original.
  const valorCusto = status === 'NaoIndicado' ? valorNaoIndicacao : (valorNaoIndicacao || antes.valor_original);

  withTransaction(db, () => {
    const despesaId = sincronizarCustoDaMulta(req, antes, status, valorCusto);
    db.prepare(`UPDATE multas SET status = ?, valor_nao_indicacao = ?, despesa_fixa_id = ?, atualizado_em = datetime('now', '-3 hours') WHERE id = ?`)
      .run(status, valorNaoIndicacao, despesaId, req.params.id);
  });
  const depois = db.prepare(`${SELECT_LISTA} WHERE m.id = ?`).get(req.params.id);
  registrarAuditoria({ usuarioId: req.usuario.id, empresaId: req.empresaId, tabela: 'multas', registroId: depois.id, acao: 'UPDATE', antes, depois });
  res.json(comDiasRestantes(depois));
}));

router.delete('/:id', requerAcessoModulo('multas', 'Gerenciar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const antes = db.prepare('SELECT * FROM multas WHERE id = ? AND empresa_id = ?').get(req.params.id, req.empresaId);
  if (!antes) throw new ApiError(404, 'Multa nao encontrada.');
  if (antes.status !== 'AguardandoIndicacao') throw new ApiError(400, 'So e possivel excluir multas ainda aguardando indicacao do condutor.');
  withTransaction(db, () => {
    db.prepare('DELETE FROM multas WHERE id = ?').run(req.params.id);
    removerAnexosDaEntidade('Multa', [antes.id]);
  });
  registrarAuditoria({ usuarioId: req.usuario.id, empresaId: req.empresaId, tabela: 'multas', registroId: antes.id, acao: 'DELETE', antes });
  res.status(204).send();
}));

// Tudo ou nada: valida todas as multas selecionadas antes de excluir
// qualquer uma - evita a confusao de "selecionei 5, sumiram so 3".
router.post('/batch-delete', requerAcessoModulo('multas', 'Gerenciar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || !ids.length) throw new ApiError(400, 'Informe a lista de ids a excluir.');
  const registros = ids.map((id) => {
    const antes = db.prepare('SELECT * FROM multas WHERE id = ? AND empresa_id = ?').get(id, req.empresaId);
    if (!antes) throw new ApiError(404, `Multa #${id} nao encontrada.`);
    if (antes.status !== 'AguardandoIndicacao') throw new ApiError(400, `A multa #${id} ja teve o condutor indicado e nao pode ser excluida em lote.`);
    return antes;
  });
  withTransaction(db, () => {
    for (const antes of registros) {
      db.prepare('DELETE FROM multas WHERE id = ?').run(antes.id);
      removerAnexosDaEntidade('Multa', [antes.id]);
      registrarAuditoria({ usuarioId: req.usuario.id, empresaId: req.empresaId, tabela: 'multas', registroId: antes.id, acao: 'DELETE', antes });
    }
  });
  res.status(204).send();
}));

// Texto pronto pra repassar ao motorista (impressao/whatsapp), mesmo padrao de /acertos/:id/whatsapp.
router.get('/:id/notificacao-condutor', requerAcessoModulo('multas', 'Visualizar'), exigirEmpresaEspecifica, asyncHandler(async (req, res) => {
  const multa = db.prepare(`${SELECT_LISTA} WHERE m.id = ? AND m.empresa_id = ?`).get(req.params.id, req.empresaId);
  if (!multa) throw new ApiError(404, 'Multa nao encontrada.');
  if (!multa.motorista_nome) throw new ApiError(400, 'Indique o condutor antes de gerar a notificacao.');

  const linhas = [
    `🚨 *Notificação de Multa de Trânsito*`,
    `🚛 Veículo: ${multa.veiculo_placa}`,
    `👤 Condutor indicado: ${multa.motorista_nome}`,
    multa.orgao_autuador ? `🏛️ Órgão autuador: ${multa.orgao_autuador}` : null,
    multa.numero_ait ? `📄 Auto de infração: ${multa.numero_ait}` : null,
    `📋 Infração: ${multa.descricao}`,
    multa.data_infracao ? `📅 Data da infração: ${multa.data_infracao.split('-').reverse().join('/')}` : null,
    `💰 Valor: ${(multa.valor_original / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`,
    '',
    'Você foi identificado como o condutor no momento da infração acima.',
  ].filter((l) => l !== null);

  res.type('text/plain').send(linhas.join('\n'));
}));

module.exports = router;
