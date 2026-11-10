/*
 * Testes do motor de preços (src/utils/precos.js): preço vigente, estoque, frete por UF,
 * cupom, desconto do Pix e parcelas. O banco é substituído por dados em memória.
 * Executar: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { calcularCarrinho, calcularFrete, ufDoCep, ErroCarrinho } = require('../src/utils/precos');
const { precoVigente, limparCacheCampanhas } = require('../src/utils/catalogo');
const { limparCachePromocoes } = require('../src/utils/promocoes');
const { limparCacheRegras, REGRAS_PADRAO } = require('../src/utils/regras');
const { bancoFalso } = require('./apoio/banco-falso');

const AMANHA = new Date(Date.now() + 24 * 60 * 60 * 1000);
const ONTEM = new Date(Date.now() - 24 * 60 * 60 * 1000);

// Catálogo mínimo: uma camiseta com tamanhos, um vinil em promoção e um pôster.
function catalogo(extra = {}) {
  return bancoFalso({
    produtos: [
      { id: 1, slug: 'camiseta', nome: 'Camiseta', banda: 'Nirvana', imagem: 'img/a.jpg', categoria_id: 1, preco: 100, preco_promocional: null, promocao_fim: null, tem_tamanhos: 1, estoque: 3, ativo: 1 },
      { id: 2, slug: 'vinil', nome: 'Vinil', banda: 'Queen', imagem: 'img/b.jpg', categoria_id: 2, preco: 200, preco_promocional: 150, promocao_fim: AMANHA, tem_tamanhos: 0, estoque: 5, ativo: 1 },
      { id: 3, slug: 'poster', nome: 'Pôster', banda: 'AC/DC', imagem: 'img/c.jpg', categoria_id: 3, preco: 50, preco_promocional: null, promocao_fim: null, tem_tamanhos: 0, estoque: 2, ativo: 1 }
    ],
    variacoes: [
      { id: 11, produto_id: 1, tamanho: 'P', estoque: 3 },
      { id: 12, produto_id: 1, tamanho: 'M', estoque: 0 }
    ],
    ...extra
  });
}

// As regras, campanhas e promoções ficam em cache por 30 segundos; cada teste começa sem cache.
test.beforeEach(() => {
  limparCacheRegras();
  limparCacheCampanhas();
  limparCachePromocoes();
});

// ------------------------------------------------------------------ Funções sem banco
test('ufDoCep descobre o estado pelas faixas de CEP', () => {
  assert.equal(ufDoCep('38500-000'), 'MG');
  assert.equal(ufDoCep('01310100'), 'SP');
  assert.equal(ufDoCep('69900-000'), 'AC');
  assert.equal(ufDoCep('00500-000'), null); // abaixo da primeira faixa
  assert.equal(ufDoCep('123'), null);
  assert.equal(ufDoCep(null), null);
});

test('calcularFrete cobra por região e zera a partir do mínimo para frete grátis', () => {
  const pago = calcularFrete('MG', 100, REGRAS_PADRAO);
  assert.equal(pago.valor, 14.9);
  assert.equal(pago.gratis, false);
  assert.deepEqual(pago.prazo, { min: 2, max: 4 });

  const gratis = calcularFrete('MG', 299, REGRAS_PADRAO);
  assert.equal(gratis.valor, 0);
  assert.equal(gratis.valorNormal, 14.9);
  assert.equal(gratis.gratis, true);

  assert.equal(calcularFrete('AM', 100, REGRAS_PADRAO).valor, 34.9);
  assert.equal(calcularFrete('XX', 100, REGRAS_PADRAO), null);
});

test('precoVigente escolhe o menor entre o preço normal, a promoção e a campanha', () => {
  const vinil = { preco: 200, preco_promocional: 150, promocao_fim: AMANHA, categoria_id: 2, banda: 'Queen' };
  assert.equal(precoVigente(vinil, []).precoFinal, 150);
  assert.equal(precoVigente(vinil, []).origem, 'promocao');

  // Campanha de 30% (R$ 140) vence a promoção de R$ 150; a de 10% (R$ 180) perde.
  const forte = precoVigente(vinil, [{ nome: 'Black Friday', alvo: 'categoria', categoria_id: 2, percentual: 30 }]);
  assert.equal(forte.precoFinal, 140);
  assert.equal(forte.origem, 'campanha');
  assert.equal(precoVigente(vinil, [{ alvo: 'banda', banda: 'Queen', percentual: 10 }]).precoFinal, 150);

  // Promoção vencida e campanha de outra categoria: vale o preço normal.
  const vencido = { ...vinil, promocao_fim: ONTEM };
  assert.equal(precoVigente(vencido, [{ alvo: 'categoria', categoria_id: 9, percentual: 50 }]).precoFinal, 200);
  assert.equal(precoVigente(vencido, []).origem, null);
});

// ------------------------------------------------------------------ calcularCarrinho
test('carrinho soma os preços vigentes, aplica frete grátis e o desconto do Pix', async () => {
  const db = catalogo();
  const c = await calcularCarrinho(db, { itens: [{ id: 1, quantidade: 2, tamanho: 'p' }, { id: 2, quantidade: 1 }], uf: 'MG', pagamento: 'pix' });

  assert.equal(c.subtotal, 350); // 2 × 100 + 150 (vinil em promoção)
  assert.equal(c.itens[0].tamanho, 'P');
  assert.equal(c.itens[1].precoOriginal, 200);
  assert.equal(c.frete.gratis, true);
  assert.equal(c.descontoPagamento, 17.5); // 5% de 350
  assert.equal(c.total, 332.5);
  assert.equal(c.quantidade, 3);
  assert.deepEqual(c.avisos, []);
});

test('abaixo do mínimo o frete é cobrado e não recebe o desconto do Pix', async () => {
  const c = await calcularCarrinho(catalogo(), { itens: [{ id: 3, quantidade: 1 }], cep: '01310-100', pagamento: 'pix' });
  assert.equal(c.frete.uf, 'SP');
  assert.equal(c.frete.valor, 19.9);
  assert.equal(c.descontoPagamento, 2.5); // 5% só dos produtos
  assert.equal(c.total, 67.4); // 50 - 2,50 + 19,90
  assert.equal(c.freteGratis.falta, 249);
});

test('sem CEP nem UF o carrinho avisa que falta o destino e não soma frete', async () => {
  const c = await calcularCarrinho(catalogo(), { itens: [{ id: 3, quantidade: 1 }] });
  assert.equal(c.frete, null);
  assert.equal(c.precisaUf, true);
  assert.equal(c.total, 50);
});

test('itens repetidos são agrupados e quantidades inválidas são descartadas', async () => {
  const c = await calcularCarrinho(catalogo(), {
    itens: [{ id: 3, quantidade: 1 }, { id: 3, quantidade: 1 }, { id: 2, quantidade: 0 }, { id: 'x', quantidade: 1 }, { id: 2, quantidade: 99 }]
  });
  assert.equal(c.itens.length, 1);
  assert.equal(c.itens[0].quantidade, 2);
});

test('no carrinho, a quantidade é ajustada ao estoque e itens indisponíveis saem com aviso', async () => {
  const c = await calcularCarrinho(catalogo(), {
    itens: [
      { id: 1, quantidade: 5, tamanho: 'P' }, // só há 3
      { id: 1, quantidade: 1, tamanho: 'M' }, // esgotado
      { id: 1, quantidade: 1, tamanho: 'GG' }, // tamanho inexistente
      { id: 99, quantidade: 1 } // fora do catálogo
    ]
  });
  assert.equal(c.itens.length, 1);
  assert.equal(c.itens[0].quantidade, 3);
  assert.deepEqual(c.avisos.map(a => a.tipo), ['quantidade', 'removido', 'removido', 'removido']);
});

test('no pedido (modo estrito), falta de estoque recusa a compra e as linhas são travadas', async () => {
  const db = catalogo();
  await assert.rejects(
    calcularCarrinho(db, { itens: [{ id: 1, quantidade: 5, tamanho: 'P' }], uf: 'MG' }, { estrito: true }),
    err => err instanceof ErroCarrinho && err.status === 409 && /Só temos 3/.test(err.message)
  );
  assert.ok(db.consultas.some(sql => sql.startsWith('SELECT * FROM produtos') && sql.endsWith('FOR UPDATE')));
  assert.ok(db.consultas.some(sql => sql.includes('FROM produto_variacoes') && sql.endsWith('FOR UPDATE')));

  await assert.rejects(calcularCarrinho(catalogo(), { itens: [] }, { estrito: true }), /carrinho está vazio/);
  await assert.rejects(calcularCarrinho(catalogo(), { itens: [{ id: 1, quantidade: 1 }] }, { estrito: true }), /Escolha o tamanho/);
});

test('campanha ativa reduz o preço do item e fica identificada', async () => {
  const db = catalogo({ campanhas: [{ id: 1, nome: 'Black Friday', slug: 'bf', alvo: 'categoria', categoria_id: 3, banda: null, percentual: 20, fim: AMANHA }] });
  const c = await calcularCarrinho(db, { itens: [{ id: 3, quantidade: 2 }] });
  assert.equal(c.itens[0].preco, 40);
  assert.equal(c.itens[0].campanha, 'Black Friday');
  assert.equal(c.subtotal, 80);
});

test('cupom percentual desconta os produtos antes do Pix e não mexe no frete', async () => {
  const db = catalogo({ cupons: [{ id: 7, codigo: 'ROCK10', tipo: 'percentual', valor: 10, ativo: 1 }] });
  const c = await calcularCarrinho(db, { itens: [{ id: 3, quantidade: 2 }], uf: 'MG', pagamento: 'pix', cupom: 'rock10' });
  assert.equal(c.cupom.codigo, 'ROCK10');
  assert.equal(c.descontoCupom, 10);
  assert.equal(c.descontoPagamento, 4.5); // 5% de 90
  assert.equal(c.total, 100.4); // 100 - 10 - 4,50 + 14,90
});

test('cupom inválido vira aviso no carrinho e erro no pedido', async () => {
  const c = await calcularCarrinho(catalogo(), { itens: [{ id: 3, quantidade: 1 }], cupom: 'NAOEXISTE' });
  assert.equal(c.cupom, null);
  assert.match(c.cupomErro, /não existe/);
  assert.equal(c.total, 50);

  await assert.rejects(
    calcularCarrinho(catalogo(), { itens: [{ id: 3, quantidade: 1 }], uf: 'MG', cupom: 'NAOEXISTE' }, { estrito: true }),
    err => err instanceof ErroCarrinho && !!err.campos.cupom
  );
});

test('cupom de frete grátis zera o frete; se o frete já é grátis, não é consumido', async () => {
  const cupons = [{ id: 8, codigo: 'FRETE', tipo: 'frete_gratis', valor: 0, ativo: 1 }];
  const pago = await calcularCarrinho(catalogo({ cupons }), { itens: [{ id: 3, quantidade: 1 }], uf: 'MG', cupom: 'FRETE' });
  assert.equal(pago.frete.valor, 0);
  assert.equal(pago.frete.porCupom, true);
  assert.equal(pago.cupom.desconto, 14.9);
  assert.equal(pago.descontoCupom, 0);
  assert.equal(pago.total, 50);

  const jaGratis = await calcularCarrinho(catalogo({ cupons }), { itens: [{ id: 2, quantidade: 2 }], uf: 'MG', cupom: 'FRETE' });
  assert.equal(jaGratis.subtotal, 300);
  assert.equal(jaGratis.cupom.semEfeito, true);
});

test('cartão: parcelas sem juros mantêm o total e parcelas com juros somam os juros', async () => {
  // Quatro vinis a R$ 150: R$ 600, valor que permite parcelar em até 12 vezes.
  const entrada = { itens: [{ id: 2, quantidade: 4 }], uf: 'MG', pagamento: 'cartao' };
  const semJuros = await calcularCarrinho(catalogo(), { ...entrada, parcelas: 3 });
  assert.equal(semJuros.parcelasEscolhidas, 3);
  assert.equal(semJuros.juros, 0);
  assert.equal(semJuros.total, 600);
  assert.equal(semJuros.descontoPagamento, 0); // o desconto do Pix não vale no cartão

  const comJuros = await calcularCarrinho(catalogo(), { ...entrada, parcelas: 12 });
  assert.ok(comJuros.juros > 0);
  assert.equal(comJuros.total, Math.round((600 + comJuros.juros) * 100) / 100);

  await assert.rejects(calcularCarrinho(catalogo(), { ...entrada, parcelas: 13 }, { estrito: true }), /parcelas indisponível/);
});

test('kit e desconto progressivo entram antes do cupom', async () => {
  const db = catalogo({
    kits: [{ id: 9, nome: 'Kit Queen', slug: 'kit-queen', preco: 180 }],
    kitItens: [{ kit_id: 9, produto_id: 2, quantidade: 1 }, { kit_id: 9, produto_id: 3, quantidade: 1 }],
    cupons: [{ id: 7, codigo: 'ROCK10', tipo: 'percentual', valor: 10, ativo: 1 }]
  });
  // Vinil (150) + pôster (50) = 200; o kit sai por 180.
  const c = await calcularCarrinho(db, { itens: [{ id: 2, quantidade: 1 }, { id: 3, quantidade: 1 }], uf: 'MG', cupom: 'ROCK10' });
  assert.equal(c.descontoKits, 20);
  assert.equal(c.kits[0].vezes, 1);
  assert.equal(c.descontoCupom, 18); // 10% de 180, não de 200
  assert.equal(c.total, 176.9); // 200 - 20 - 18 + 14,90
});
