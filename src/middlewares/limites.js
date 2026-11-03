/*
 * Limites de tentativas por endereço IP nas rotas sensíveis.
 * Dificultam adivinhar senhas por tentativa e erro e o envio repetido de pedidos de recuperação.
 * Ao passar do limite, a rota responde 429 com a mesma estrutura { erro } das demais.
 */
const { rateLimit } = require('express-rate-limit');

const QUINZE_MINUTOS = 15 * 60 * 1000;

// Cria um limitador com a mensagem em português usada pelas páginas.
function limitador(maximo, janela, mensagem, opcoes = {}) {
  return rateLimit({
    windowMs: janela,
    limit: maximo,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { erro: mensagem },
    ...opcoes
  });
}

// Login: só as tentativas erradas contam, então quem acerta a senha não é bloqueado.
const limiteLogin = limitador(8, QUINZE_MINUTOS,
  'Muitas tentativas de login. Aguarde 15 minutos e tente de novo.', { skipSuccessfulRequests: true });

const limiteCadastro = limitador(10, 60 * 60 * 1000,
  'Muitos cadastros feitos a partir desta rede. Tente novamente mais tarde.');

// Recuperação e redefinição de senha.
const limiteRecuperacao = limitador(5, QUINZE_MINUTOS,
  'Muitos pedidos de recuperação de senha. Aguarde 15 minutos e tente de novo.');

// Pedidos de "avise-me" e outras ações públicas que gravam no banco.
const limiteAviseMe = limitador(15, QUINZE_MINUTOS,
  'Muitos pedidos de aviso em pouco tempo. Aguarde alguns minutos e tente de novo.');

// Rastreio sem login: evita tentar números de pedido em sequência.
const limiteRastreio = limitador(20, QUINZE_MINUTOS,
  'Muitas consultas de rastreio em pouco tempo. Aguarde alguns minutos e tente de novo.');

module.exports = { limiteLogin, limiteCadastro, limiteRecuperacao, limiteAviseMe, limiteRastreio };
