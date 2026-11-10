/*
 * Testes de kits e desconto progressivo (src/utils/promocoes.js) e das regras de
 * parcelamento e Pix (src/utils/regras.js). São funções puras: não usam banco.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { aplicarPromocoes } = require('../src/utils/promocoes');
const { REGRAS_PADRAO, centavos, calcularParcelas, resumoPagamento } = require('../src/utils/regras');

const item = (id, categoriaId, preco, quantidade) => ({ id, categoriaId, preco, quantidade, total: centavos(preco * quantidade) });
const kit = (id, preco, itens) => ({ id, nome: `Kit ${id}`, slug: `kit-${id}`, preco, itens: itens.map(([produto_id, quantidade]) => ({ produto_id, quantidade })) });
const regra = (id, categoria_id, quantidade_minima, percentual, categoria_nome = null) => ({ id, nome: `Regra ${id}`, categoria_id, quantidade_minima, percentual, categoria_nome });

// ------------------------------------------------------------------ Kits
test('kit completo: o desconto é a diferença para o preço do kit, repartida entre os produtos', () => {
  const itens = [item(1, 1, 100, 1), item(2, 2, 200, 1)];
  const r = aplicarPromocoes(itens, { kits: [kit(9, 250, [[1, 1], [2, 1]])], regras: [] });

  assert.equal(r.descontoKits, 50);
  assert.equal(r.kits[0].vezes, 1);
  // Repartido conforme o valor de cada produto: 1/3 e 2/3 de R$ 50.
  assert.equal(itens[0].descontoKit, 16.67);
  assert.equal(itens[1].descontoKit, 33.33);
  assert.equal(itens[0].liquido, 83.33);
  assert.equal(itens[1].liquido, 166.67);
});

test('kit vale uma vez para cada conjunto completo no carrinho', () => {
  const itens = [item(1, 1, 100, 3), item(2, 2, 200, 2)];
  const r = aplicarPromocoes(itens, { kits: [kit(9, 250, [[1, 1], [2, 1]])], regras: [] });
  assert.equal(r.kits[0].vezes, 2);
  assert.equal(r.descontoKits, 100);
  assert.equal(itens[0].emKit, 2); // sobra uma camiseta fora do kit
});

test('kit incompleto ou sem economia não é aplicado', () => {
  const incompleto = aplicarPromocoes([item(1, 1, 100, 1)], { kits: [kit(9, 250, [[1, 1], [2, 1]])], regras: [] });
  assert.deepEqual(incompleto.kits, []);
  assert.equal(incompleto.descontoKits, 0);

  // Com os produtos em promoção, a soma (300) não passa do preço do kit (320).
  const semEconomia = aplicarPromocoes([item(1, 1, 100, 1), item(2, 2, 200, 1)], { kits: [kit(9, 320, [[1, 1], [2, 1]])], regras: [] });
  assert.deepEqual(semEconomia.kits, []);
});

test('tamanhos diferentes do mesmo produto contam juntos para o kit', () => {
  // Duas linhas da camiseta (P e G) e um kit que pede duas camisetas.
  const itens = [item(1, 1, 100, 1), item(1, 1, 100, 1)];
  const r = aplicarPromocoes(itens, { kits: [kit(9, 160, [[1, 2]])], regras: [] });
  assert.equal(r.descontoKits, 40);
  assert.equal(itens[0].descontoKit + itens[1].descontoKit, 40);
});

// ------------------------------------------------------------------ Desconto progressivo
test('progressivo usa a maior faixa alcançada e sugere a próxima', () => {
  const regras = [regra(1, 1, 2, 10, 'Camisetas'), regra(2, 1, 3, 15, 'Camisetas')];

  const duas = [item(1, 1, 100, 2)];
  const r2 = aplicarPromocoes(duas, { kits: [], regras });
  assert.equal(r2.descontoProgressivo, 20);
  assert.equal(r2.progressivo[0].percentual, 10);
  assert.equal(r2.dica.falta, 1);
  assert.match(r2.dica.mensagem, /Leve mais 1 item em camisetas e ganhe 15%/);

  const tres = [item(1, 1, 100, 3)];
  const r3 = aplicarPromocoes(tres, { kits: [], regras });
  assert.equal(r3.descontoProgressivo, 45);
  assert.equal(r3.dica, null);
});

test('abaixo da primeira faixa não há desconto, mas há dica', () => {
  const r = aplicarPromocoes([item(1, 1, 100, 1)], { kits: [], regras: [regra(1, 1, 2, 10, 'Camisetas')] });
  assert.equal(r.descontoProgressivo, 0);
  assert.equal(r.dica.falta, 1);
});

test('regra da categoria e regra geral não se somam: vale a maior', () => {
  const itens = [item(1, 1, 100, 2), item(2, 2, 200, 1)];
  const r = aplicarPromocoes(itens, { kits: [], regras: [regra(1, 1, 2, 10, 'Camisetas'), regra(2, null, 3, 5)] });
  assert.equal(itens[0].descontoProgressivo, 20); // 10% da categoria
  assert.equal(itens[1].descontoProgressivo, 10); // 5% da regra geral
  assert.equal(r.descontoProgressivo, 30);
});

test('unidades usadas em um kit ficam fora do desconto progressivo', () => {
  const itens = [item(1, 1, 100, 2), item(2, 2, 200, 1)];
  const r = aplicarPromocoes(itens, { kits: [kit(9, 250, [[1, 1], [2, 1]])], regras: [regra(1, 1, 1, 10, 'Camisetas')] });
  assert.equal(r.descontoKits, 50);
  assert.equal(itens[0].descontoProgressivo, 10); // só a camiseta que sobrou
  assert.equal(itens[0].liquido, 173.33); // 200 - 16,67 - 10
});

// ------------------------------------------------------------------ Parcelas e Pix
test('centavos elimina resíduos de ponto flutuante', () => {
  assert.equal(centavos(0.1 + 0.2), 0.3);
  assert.equal(centavos(10.005 * 3), 30.02);
});

test('parcelas: sem juros até o limite, com juros depois, sempre acima da parcela mínima', () => {
  const opcoes = calcularParcelas(600, REGRAS_PADRAO);
  assert.equal(opcoes.length, 12);
  for (const o of opcoes.slice(0, 6)) {
    assert.equal(o.juros, false);
    assert.equal(o.total, 600);
  }
  assert.equal(opcoes[2].valor, 200);
  for (const o of opcoes.slice(6)) {
    assert.equal(o.juros, true);
    assert.ok(o.total > 600);
    assert.equal(o.total, centavos(o.valor * o.n));
  }
  // Mais parcelas com juros custam mais no total.
  assert.ok(opcoes[11].total > opcoes[6].total);
});

test('parcelas menores que o mínimo não são oferecidas', () => {
  assert.deepEqual(calcularParcelas(50, REGRAS_PADRAO).map(o => o.n), [1]); // 2x daria R$ 25
  assert.deepEqual(calcularParcelas(90, REGRAS_PADRAO).map(o => o.n), [1, 2, 3]);
});

test('resumoPagamento informa o preço no Pix e a maior parcela sem juros', () => {
  assert.deepEqual(resumoPagamento(100, REGRAS_PADRAO), { precoPix: 95, descontoPix: 5, parcelamento: { n: 3, valor: 33.33 } });
  assert.equal(resumoPagamento(40, REGRAS_PADRAO).parcelamento, null);
});
