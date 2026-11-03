/* Controlador da página entrega.html: mostra o valor do frete grátis configurado no painel. */
$(function () {
  RS.configuracoes().then(c => {
    if (c && c.frete_gratis_minimo) $('#entrega-minimo').text(RS.moeda(Number(c.frete_gratis_minimo)));
  });
});
