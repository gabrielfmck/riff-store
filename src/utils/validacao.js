/*
 * Validações compartilhadas evitam repetir as mesmas regras em várias rotas.
 * A formatação dos produtos (preço vigente, tamanhos e selos) fica em catalogo.js.
 */
// Validações de texto, e-mail, telefone e slug usadas pelas rotas da API.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Remove espaços das pontas e limita o tamanho de um texto vindo do cliente.
function texto(valor, max = 255) {
  if (valor === undefined || valor === null) return '';
  return String(valor).trim().slice(0, max);
}

// Expressão regular confere o formato do endereço; não verifica se a caixa postal existe.
function emailValido(email) {
  return EMAIL_RE.test(email);
}

// Remove a máscara visual antes de validar a quantidade de dígitos com DDD.
function telefoneValido(tel) {
  const digitos = String(tel || '').replace(/\D/g, '');
  return digitos.length >= 10 && digitos.length <= 11;
}

// Gera o slug (identificador de URL) a partir de um nome.
function gerarSlug(nome) {
  // A normalização separa os acentos antes de removê-los; espaços e símbolos viram hífens na URL.
  return String(nome)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 150);
}

const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR',
  'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

// Endereço de entrega: as mesmas regras valem para o pedido e para os endereços salvos.
// Devolve os campos limpos e os erros por campo (nomes iguais aos dos formulários).
function validarEndereco(body) {
  const d = {
    cep: texto(body.cep, 9),
    endereco: texto(body.endereco, 160),
    numero: texto(body.numero, 10),
    complemento: texto(body.complemento, 80),
    bairro: texto(body.bairro, 80),
    cidade: texto(body.cidade, 80),
    uf: texto(body.uf, 2).toUpperCase()
  };
  const erros = {};
  if (!/^\d{5}-?\d{3}$/.test(d.cep)) erros.cep = 'Informe um CEP válido (00000-000).';
  if (d.endereco.length < 3) erros.endereco = 'Informe o endereço.';
  if (!d.numero) erros.numero = 'Informe o número.';
  if (d.bairro.length < 2) erros.bairro = 'Informe o bairro.';
  if (d.cidade.length < 2) erros.cidade = 'Informe a cidade.';
  if (!UFS.includes(d.uf)) erros.uf = 'Selecione o estado.';
  if (d.cep.length === 8) d.cep = `${d.cep.slice(0, 5)}-${d.cep.slice(5)}`;
  return { dados: d, erros };
}

// Ícones que o painel pode escolher para os anúncios (nomes do Bootstrap Icons).
const ICONES_ANUNCIO = ['megaphone', 'truck', 'ticket-perforated', 'lightning-charge', 'credit-card', 'percent', 'gift', 'arrow-repeat', 'star', 'fire', 'vinyl', 'calendar-event'];

// Link de anúncio: página da própria loja (ex.: produtos.html?promocao=1), âncora (#...) ou https.
// Bloqueia esquemas como javascript:, que executariam código ao clicar.
function linkSeguro(link) {
  return /^(https:\/\/[^\s"'<>]+|#[\w-]+|[\w-]+\.html([?#][^\s"'<>]*)?)$/.test(link);
}

module.exports = { texto, emailValido, telefoneValido, gerarSlug, validarEndereco, linkSeguro, ICONES_ANUNCIO, UFS };
