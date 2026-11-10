/*
 * Testes das validações compartilhadas pelas rotas (src/utils/validacao.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { texto, emailValido, telefoneValido, gerarSlug, validarEndereco, linkSeguro } = require('../src/utils/validacao');

test('texto remove espaços das pontas, limita o tamanho e aceita valores ausentes', () => {
  assert.equal(texto('  rock  '), 'rock');
  assert.equal(texto('abcdef', 3), 'abc');
  assert.equal(texto(undefined), '');
  assert.equal(texto(null), '');
  assert.equal(texto(42), '42');
});

test('emailValido e telefoneValido conferem o formato', () => {
  assert.ok(emailValido('cliente@riffstore.com'));
  assert.ok(!emailValido('cliente@riffstore'));
  assert.ok(!emailValido('cliente riff@store.com'));
  assert.ok(telefoneValido('(34) 99999-9999'));
  assert.ok(telefoneValido('3432221111'));
  assert.ok(!telefoneValido('99999-9999')); // sem DDD
  assert.ok(!telefoneValido(null));
});

test('gerarSlug remove acentos e símbolos', () => {
  assert.equal(gerarSlug('Pôster AC/DC – Let There Be Rock'), 'poster-ac-dc-let-there-be-rock');
  assert.equal(gerarSlug('  Legião Urbana: Dois  '), 'legiao-urbana-dois');
});

test('validarEndereco aceita um endereço completo e padroniza o CEP e a UF', () => {
  const { dados, erros } = validarEndereco({
    cep: '38500000', endereco: 'Rua das Guitarras', numero: '10', complemento: '', bairro: 'Centro', cidade: 'Monte Carmelo', uf: 'mg'
  });
  assert.deepEqual(erros, {});
  assert.equal(dados.cep, '38500-000');
  assert.equal(dados.uf, 'MG');
});

test('validarEndereco aponta cada campo com problema', () => {
  const { erros } = validarEndereco({ cep: '123', endereco: 'R', numero: '', bairro: '', cidade: 'X', uf: 'ZZ' });
  assert.deepEqual(Object.keys(erros).sort(), ['bairro', 'cep', 'cidade', 'endereco', 'numero', 'uf']);
});

test('linkSeguro aceita páginas da loja, âncoras e https, e bloqueia javascript:', () => {
  assert.ok(linkSeguro('produtos.html?promocao=1'));
  assert.ok(linkSeguro('#ofertas'));
  assert.ok(linkSeguro('https://exemplo.com/pagina'));
  assert.ok(!linkSeguro('javascript:alert(1)'));
  assert.ok(!linkSeguro('http://exemplo.com'));
  assert.ok(!linkSeguro('//exemplo.com'));
  assert.ok(!linkSeguro('produtos.html" onclick="x'));
});
