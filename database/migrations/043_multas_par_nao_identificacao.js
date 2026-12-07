// Pareia cada infracao com a multa por NAO IDENTIFICACAO do condutor que ela gerou.
//  - renainf_original: na penalidade (5002-0), o "RENAINF multa original" que vem no PDF; liga com o renainf da infracao.
//  - exige_indicacao: 0 quando a notificacao nao traz prazo para identificar o condutor (infracao do proprietario, ex.: excesso
//    de peso): essa nao gera penalidade por nao identificacao. As importadas assim ja tinham a observacao abaixo.
module.exports.up = function up(db) {
  const colunas = db.prepare('PRAGMA table_info(multas)').all().map((c) => c.name);
  if (!colunas.includes('renainf_original')) db.exec('ALTER TABLE multas ADD COLUMN renainf_original TEXT');
  if (!colunas.includes('exige_indicacao')) {
    db.exec('ALTER TABLE multas ADD COLUMN exige_indicacao INTEGER NOT NULL DEFAULT 1');
    db.exec("UPDATE multas SET exige_indicacao = 0 WHERE observacoes LIKE '%NAO TRAZ PRAZO DE INDICACAO DO CONDUTOR%'");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_multas_renainf_original ON multas(empresa_id, renainf_original) WHERE renainf_original IS NOT NULL');
};
