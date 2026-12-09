// Testes da descrição das ações do histórico do painel (src/utils/registro.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { descreverAcao } = require('../src/utils/registro');

test('método HTTP vira o verbo do histórico', () => {
  assert.equal(descreverAcao('POST', 'produtos', null, null), 'criou');
  assert.equal(descreverAcao('PUT', 'produtos', '12', null), 'editou');
  assert.equal(descreverAcao('PATCH', 'cupons', '3', null), 'alterou');
  assert.equal(descreverAcao('DELETE', 'banners', '7', null), 'excluiu');
});

test('rotas especiais recebem um verbo próprio', () => {
  assert.equal(descreverAcao('POST', 'produtos', '12', 'duplicar'), 'duplicou');
  assert.equal(descreverAcao('POST', 'pedidos', '47', 'cancelar'), 'cancelou');
  assert.equal(descreverAcao('POST', 'mensagens', '5', 'resposta'), 'respondeu');
  assert.equal(descreverAcao('PUT', 'pedidos', '47', 'entrega'), 'corrigiu a entrega');
  assert.equal(descreverAcao('PATCH', 'produtos', '12', 'variacoes'), 'alterou o estoque');
  assert.equal(descreverAcao('PUT', 'categorias', 'ordem', null), 'reordenou');
  assert.equal(descreverAcao('POST', 'imagens', null, null), 'enviou');
});
