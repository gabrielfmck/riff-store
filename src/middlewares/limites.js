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

// Fale conosco e newsletter: formulários públicos que gravam no banco.
const limiteContato = limitador(5, QUINZE_MINUTOS,
  'Muitas mensagens enviadas em pouco tempo. Aguarde alguns minutos e tente de novo.');
const limiteNewsletter = limitador(10, QUINZE_MINUTOS,
  'Muitas inscrições em pouco tempo. Aguarde alguns minutos e tente de novo.');

// Cupons: evita descobrir códigos por tentativa e erro no campo de cupom.
const limiteCupom = limitador(20, QUINZE_MINUTOS,
  'Muitas tentativas de cupom. Aguarde alguns minutos e tente de novo.');
// O cálculo do carrinho também confere o cupom. Ele roda a cada mudança no carrinho, então
// o limite é mais alto e só conta as requisições que trazem um código.
const limiteCupomNoCarrinho = limitador(150, QUINZE_MINUTOS,
  'Muitas tentativas de cupom. Aguarde alguns minutos e tente de novo.', { skip: req => !(req.body && req.body.cupom) });

module.exports = {
  limiteLogin, limiteCadastro, limiteRecuperacao, limiteAviseMe, limiteRastreio,
  limiteContato, limiteNewsletter, limiteCupom, limiteCupomNoCarrinho
};
