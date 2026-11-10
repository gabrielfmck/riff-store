/*
 * Testes das regras de cupons (src/utils/cupons.js): tipos de desconto, validade,
 * pedido mínimo, categoria, limites de uso e exigência da newsletter.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { verificarCupom, calcularDescontoCupom, descreverCupom, ErroCupom } = require('../src/utils/cupons');
const { bancoFalso } = require('./apoio/banco-falso');

const DIA = 24 * 60 * 60 * 1000;
const cupom = (extra = {}) => ({
  id: 1, codigo: 'ROCK10', tipo: 'percentual', valor: 10, ativo: 1, inicio: null, fim: null, categoria_id: null,
  pedido_minimo: null, limite_total: null, limite_cliente: null, exige_newsletter: 0, ...extra
});
const ITENS = [{ id: 1, categoriaId: 1, total: 100 }, { id: 2, categoriaId: 2, total: 200 }];
const contexto = (extra = {}) => ({ emails: ['fa@rock.com'], usuarioId: 5, subtotal: 300, itens: ITENS, ...extra });

// Confere que o cupom é recusado com uma mensagem para o cliente.
const recusa = (db, mensagem, ctx = contexto(), codigo = 'ROCK10') =>
  assert.rejects(verificarCupom(db, codigo, ctx), err => err instanceof ErroCupom && mensagem.test(err.message));

// ------------------------------------------------------------------ Cálculo do desconto
test('desconto percentual e de valor fixo sobre os produtos', () => {
  assert.equal(calcularDescontoCupom({ tipo: 'percentual', valor: 10 }, ITENS), 30);
  assert.equal(calcularDescontoCupom({ tipo: 'valor', valor: 50 }, ITENS), 50);
  // O valor fixo nunca passa do total dos produtos.
  assert.equal(calcularDescontoCupom({ tipo: 'valor', valor: 500 }, ITENS), 300);
  assert.equal(calcularDescontoCupom({ tipo: 'frete_gratis', valor: 0 }, ITENS), 0);
});

test('cupom de categoria só alcança os itens dessa categoria', () => {
  assert.equal(calcularDescontoCupom({ tipo: 'percentual', valor: 10, categoria_id: 2 }, ITENS), 20);
});

test('o cupom incide sobre o valor que sobrou depois de kits e progressivo', () => {
  const comPromocoes = [{ id: 1, categoriaId: 1, total: 100, liquido: 80 }, { id: 2, categoriaId: 2, total: 200, liquido: 200 }];
  assert.equal(calcularDescontoCupom({ tipo: 'percentual', valor: 10 }, comPromocoes), 28);
});

test('descreverCupom monta o texto mostrado ao cliente', () => {
  assert.equal(descreverCupom({ tipo: 'percentual', valor: 10 }), '10% de desconto');
  assert.equal(descreverCupom({ tipo: 'percentual', valor: 15, categoria_nome: 'Camisetas' }), '15% de desconto em Camisetas');
  assert.equal(descreverCupom({ tipo: 'frete_gratis' }), 'Frete grátis');
});

// ------------------------------------------------------------------ Validação
test('cupom válido devolve os dados usados no cálculo, sem diferenciar maiúsculas', async () => {
  const c = await verificarCupom(bancoFalso({ cupons: [cupom()] }), '  rock10 ', contexto());
  assert.deepEqual(c, { id: 1, codigo: 'ROCK10', tipo: 'percentual', valor: 10, categoria_id: null, descricao: '10% de desconto' });
});

test('código vazio, inexistente ou desativado é recusado', async () => {
  await recusa(bancoFalso(), /Digite o código/, contexto(), '   ');
  await recusa(bancoFalso(), /não existe/);
  await recusa(bancoFalso({ cupons: [cupom({ ativo: 0 })] }), /não está mais disponível/);
});

test('cupom fora do período é recusado', async () => {
  await recusa(bancoFalso({ cupons: [cupom({ inicio: new Date(Date.now() + DIA) })] }), /vale a partir de/);
  await recusa(bancoFalso({ cupons: [cupom({ fim: new Date(Date.now() - DIA) })] }), /expirou em/);
});

test('pedido mínimo: a mensagem diz quanto falta', async () => {
  const db = bancoFalso({ cupons: [cupom({ pedido_minimo: 400 })] });
  await recusa(db, /Faltam R\$\s100,00/);
  assert.ok(await verificarCupom(db, 'ROCK10', contexto({ subtotal: 400 })));
});

test('cupom de categoria exige um item dessa categoria no carrinho', async () => {
  const db = bancoFalso({ cupons: [cupom({ categoria_id: 3 })], categorias: [{ id: 3, nome: 'Pôsteres' }] });
  await recusa(db, /só para produtos da categoria Pôsteres/);
});

test('limite total de usos', async () => {
  const usosCupom = [{ cupom_id: 1, pedido_id: 1, usuario_id: 8, email: 'a@a.com' }, { cupom_id: 1, pedido_id: 2, usuario_id: 9, email: 'b@b.com' }];
  await recusa(bancoFalso({ cupons: [cupom({ limite_total: 2 })], usosCupom }), /limite de usos/);
  assert.ok(await verificarCupom(bancoFalso({ cupons: [cupom({ limite_total: 3 })], usosCupom }), 'ROCK10', contexto()));
});

test('limite por cliente considera a conta e o e-mail do pedido', async () => {
  const cupons = [cupom({ limite_cliente: 1 })];
  // Mesma conta.
  await recusa(bancoFalso({ cupons, usosCupom: [{ cupom_id: 1, pedido_id: 1, usuario_id: 5, email: 'outro@rock.com' }] }), /já usou o cupom/);
  // Outra conta, mesmo e-mail.
  await recusa(bancoFalso({ cupons, usosCupom: [{ cupom_id: 1, pedido_id: 1, usuario_id: 77, email: 'fa@rock.com' }] }), /já usou o cupom/);
  // Uso de outro cliente não bloqueia.
  assert.ok(await verificarCupom(bancoFalso({ cupons, usosCupom: [{ cupom_id: 1, pedido_id: 1, usuario_id: 77, email: 'x@x.com' }] }), 'ROCK10', contexto()));
});

test('cupom da newsletter exige um e-mail inscrito', async () => {
  const cupons = [cupom({ exige_newsletter: 1 })];
  await recusa(bancoFalso({ cupons }), /newsletter/);
  await recusa(bancoFalso({ cupons, newsletter: [{ email: 'fa@rock.com' }] }), /newsletter/, contexto({ emails: [] }));
  assert.ok(await verificarCupom(bancoFalso({ cupons, newsletter: [{ email: 'fa@rock.com' }] }), 'ROCK10', contexto({ emails: [' FA@rock.com '] })));
});

test('no pedido, a linha do cupom é travada até o fim da transação', async () => {
  const db = bancoFalso({ cupons: [cupom()] });
  await verificarCupom(db, 'ROCK10', contexto({ travar: true }));
  assert.ok(db.consultas[0].endsWith('FOR UPDATE'));
});
