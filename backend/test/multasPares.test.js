const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { db, login, api, criarEmpresa } = require('./helpers');
const migracao043 = require('../../database/migrations/043_multas_par_nao_identificacao');
const { hojeIsoBrasilia, somarDiasIso } = require('../src/utils/dataHora');

// Multas pareadas: cada infracao com a multa por NAO IDENTIFICACAO (5002-0) que ela gerou, ligadas pelo "RENAINF multa original".

let admin, outra, veiculoId, motoristaId;
const hoje = hojeIsoBrasilia();
const emDias = (n) => somarDiasIso(hoje, n);

before(async () => {
  const token = await login();
  const empresa = criarEmpresa({ razao_social: 'Multas Pares LTDA' });
  const empresaB = criarEmpresa({ razao_social: 'Multas Pares Outra LTDA' });
  admin = () => api(token, empresa);
  outra = () => api(token, empresaB);
  const v = await admin().post('/api/veiculos').send({ placa: 'PAR1A23', tipo: 'Cavalo', qtd_eixos: 3 });
  veiculoId = v.body.id;
  const m = await admin().post('/api/motoristas').send({ nome: 'Motorista Par', cpf: '98765432100', cnh: '1', cnh_validade: '2030-01-01' });
  motoristaId = m.body.id;
});

let contador = 0;
async function criar(dados = {}, quem = admin, veiculo = veiculoId) {
  contador += 1;
  const r = await quem().post('/api/multas').send({
    veiculo_id: veiculo, descricao: `Infracao ${contador}`, valor_original: 13016, data_infracao: emDias(-40), data_notificacao: emDias(-35),
    numero_ait: `AIT${contador}`, renainf: `900000000${String(contador).padStart(2, '0')}`, codigo_infracao: '7455-0', ...dados,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const blocos = async () => (await admin().get('/api/multas/pares')).body.blocos;
const blocoDe = async (multaId) => (await blocos()).find((b) => (b.origem && b.origem.id === multaId) || b.penalidades.some((p) => p.id === multaId));
const prazo = (id, dias) => db.prepare('UPDATE multas SET prazo_indicacao = ? WHERE id = ?').run(emDias(dias), id);

test('infracao e penalidade ficam no mesmo bloco, com o total do par, e a infracao ganha penalidade_id na lista', async () => {
  const origem = await criar({ valor_original: 19523, motorista_id: motoristaId });
  const penalidade = await criar({ valor_original: 39046, codigo_infracao: '5002-0', renainf_original: origem.renainf, descricao: 'Nao identificacao do condutor' });
  assert.equal(penalidade.renainf_original, origem.renainf);

  const b = await blocoDe(origem.id);
  assert.equal(b.situacao, 'gerou_penalidade');
  assert.equal(b.origem.id, origem.id);
  assert.deepEqual(b.penalidades.map((p) => p.id), [penalidade.id]);
  assert.equal(b.valor_total, 19523 + 39046);
  assert.equal(b.estimativa_penalidade, null);
  assert.equal(b.motorista_nome, 'MOTORISTA PAR');
  assert.equal((await blocos()).filter((x) => x.penalidades.some((p) => p.id === penalidade.id)).length, 1, 'a penalidade nao vira bloco separado');

  const lista = (await admin().get('/api/multas')).body;
  assert.equal(lista.find((m) => m.id === origem.id).penalidade_id, penalidade.id);
  assert.equal(lista.find((m) => m.id === penalidade.id).penalidade_id, null);
});

test('penalidade cuja infracao nao esta no sistema vira bloco proprio "sem_origem"; infracao cadastrada depois pareia sozinha', async () => {
  const penalidade = await criar({ codigo_infracao: '5002-0', renainf_original: '77777777777', valor_original: 26032 });
  let b = await blocoDe(penalidade.id);
  assert.equal(b.situacao, 'sem_origem');
  assert.equal(b.origem, null);
  assert.equal(b.valor_total, 26032);
  const origem = await criar({ renainf: '77777777777' });
  b = await blocoDe(penalidade.id);
  assert.equal(b.situacao, 'gerou_penalidade');
  assert.equal(b.origem.id, origem.id);
});

test('informar o motorista NAO e indicar: a multa fica em aberto e a penalidade e esperada; so a indicacao registrada tira', async () => {
  const comMotorista = await criar({ motorista_id: motoristaId });
  assert.equal(comMotorista.status, 'AguardandoIndicacao', 'cadastrar com motorista nao marca como indicado');
  assert.equal(comMotorista.condutor_indicado_em, null);
  prazo(comMotorista.id, 5);
  let b = await blocoDe(comMotorista.id);
  assert.equal(b.situacao, 'a_chegar');
  assert.equal(b.previsao_chegada, emDias(26), 'cerca de 3 semanas depois do prazo');
  assert.equal(b.estimativa_penalidade, 26032);

  const semMotorista = await criar(); prazo(semMotorista.id, 5);
  const definir = await admin().post('/api/multas/' + semMotorista.id + '/motorista').send({ motorista_id: motoristaId });
  assert.equal(definir.status, 200, JSON.stringify(definir.body));
  assert.equal(definir.body.motorista_nome, 'MOTORISTA PAR');
  assert.equal(definir.body.status, 'AguardandoIndicacao');
  const limpar = await admin().post('/api/multas/' + semMotorista.id + '/motorista').send({ motorista_id: null });
  assert.equal(limpar.body.motorista_id, null);
  assert.equal((await admin().post('/api/multas/' + semMotorista.id + '/motorista').send({ motorista_id: 999999 })).status, 400);

  const editado = await admin().put('/api/multas/' + semMotorista.id).send({ motorista_id: motoristaId });
  assert.equal(editado.status, 200, JSON.stringify(editado.body));
  assert.equal(editado.body.motorista_id, motoristaId, 'o formulario de edicao grava o motorista');

  const indicar = await admin().post('/api/multas/' + comMotorista.id + '/indicar-condutor').send({ motorista_id: motoristaId });
  assert.equal(indicar.body.status, 'CondutorIndicado');
  b = await blocoDe(comMotorista.id);
  assert.equal(b.situacao, 'indicada');
  assert.equal(b.estimativa_penalidade, null);
  await admin().post('/api/multas/' + comMotorista.id + '/status').send({ status: 'AguardandoIndicacao' });
  assert.equal((await blocoDe(comMotorista.id)).situacao, 'a_chegar', 'desfazer a indicacao volta a esperar a penalidade');
});

test('situacoes sem penalidade: vai chegar, ja devia ter chegado, nao gera, cancelada; paga continua esperando', async () => {
  db.prepare('DELETE FROM multas WHERE empresa_id = (SELECT empresa_id FROM veiculos WHERE id = ?)').run(veiculoId);
  const longe = await criar(); prazo(longe.id, 40);
  const perto = await criar(); prazo(perto.id, 2);
  const vencidaRecente = await criar(); prazo(vencidaRecente.id, -45);
  const antiga = await criar(); prazo(antiga.id, -46);
  const semIndicacao = await criar(); prazo(semIndicacao.id, 5); db.prepare('UPDATE multas SET exige_indicacao = 0 WHERE id = ?').run(semIndicacao.id);
  const cancelada = await criar(); db.prepare("UPDATE multas SET status = 'Cancelada' WHERE id = ?").run(cancelada.id);
  const paga = await criar(); prazo(paga.id, 10); db.prepare("UPDATE multas SET status = 'Paga' WHERE id = ?").run(paga.id);

  const sit = async (m) => (await blocoDe(m.id)).situacao;
  assert.equal(await sit(longe), 'a_chegar');
  assert.equal(await sit(vencidaRecente), 'a_chegar');
  assert.equal(await sit(antiga), 'atrasada');
  assert.equal((await blocoDe(antiga.id)).estimativa_penalidade, 26032);
  assert.equal(await sit(semIndicacao), 'sem_indicacao');
  assert.equal((await blocoDe(semIndicacao.id)).estimativa_penalidade, null);
  assert.equal(await sit(cancelada), 'cancelada');
  assert.equal(await sit(paga), 'a_chegar', 'pagar a infracao nao evita a penalidade');

  // ordem: as que vao chegar primeiro, pela previsao mais proxima
  const primeiras = (await blocos()).slice(0, 4).map((x) => x.origem.id);
  assert.deepEqual(primeiras, [vencidaRecente.id, perto.id, paga.id, longe.id]);
});

test('nao pareia com multa de outra empresa', async () => {
  const v = await outra().post('/api/veiculos').send({ placa: 'PAR2B34', tipo: 'Cavalo', qtd_eixos: 3 });
  await criar({ renainf: '55555555555' }, outra, v.body.id);
  const penalidade = await criar({ codigo_infracao: '5002-0', renainf_original: '55555555555' });
  assert.equal((await blocoDe(penalidade.id)).situacao, 'sem_origem');
});

test('editar a multa liga/desliga a penalidade e NAO recalcula o prazo importado quando a data da notificacao nao muda', async () => {
  const origem = await criar(); prazo(origem.id, 25);
  const penalidade = await criar({ codigo_infracao: '5002-0' });
  assert.equal((await blocoDe(penalidade.id)).situacao, 'sem_origem');

  const atual = (await admin().get(`/api/multas/${origem.id}`)).body;
  const edit = await admin().put(`/api/multas/${origem.id}`).send({ data_notificacao: atual.data_notificacao, observacoes: 'so uma anotacao' });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal(edit.body.prazo_indicacao, emDias(25), 'o prazo que veio do PDF continua');

  const ligada = await admin().put(`/api/multas/${penalidade.id}`).send({ renainf_original: origem.renainf });
  assert.equal(ligada.status, 200, JSON.stringify(ligada.body));
  assert.equal((await blocoDe(origem.id)).situacao, 'gerou_penalidade');

  const mudou = await admin().put(`/api/multas/${origem.id}`).send({ data_notificacao: emDias(-10) });
  assert.equal(mudou.body.prazo_indicacao, emDias(20), 'mudando a data da notificacao o prazo e recalculado (30 dias)');
});

test('migracao 043: cria as colunas, marca as que nao pedem indicacao e pode rodar de novo', () => {
  const antigo = new DatabaseSync(':memory:');
  antigo.exec(`CREATE TABLE multas (id INTEGER PRIMARY KEY, empresa_id INTEGER, renainf TEXT, observacoes TEXT);
    INSERT INTO multas (empresa_id, observacoes) VALUES (1, 'IMPORTADA... A NOTIFICACAO NAO TRAZ PRAZO DE INDICACAO DO CONDUTOR: USADO O PRAZO DE DEFESA PREVIA.'), (1, 'OUTRA'), (1, NULL);`);
  migracao043.up(antigo);
  migracao043.up(antigo);
  assert.deepEqual(antigo.prepare('SELECT exige_indicacao AS e FROM multas ORDER BY id').all().map((r) => r.e), [0, 1, 1]);
  assert.ok(antigo.prepare('PRAGMA table_info(multas)').all().some((c) => c.name === 'renainf_original'));
});
