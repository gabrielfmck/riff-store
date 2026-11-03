/* Controlador da página favoritos.html.
 * Os ids ficam em RS.favoritos (navegador e, com login, a conta); os dados atuais de cada
 * produto (preço, estoque e selos) vêm da API do catálogo.
 */
$(function () {
  const { api, favoritos, cardProduto, registrarProdutos } = RS;

  RS.sessao().then(u => {
    $('#aviso-conta').html(u
      ? 'Sua lista fica salva na sua conta e aparece em qualquer aparelho em que você entrar.'
      : 'Sua lista está guardada só neste navegador. <a href="login.html?voltar=favoritos.html">Entre na sua conta</a> para salvá-la.');
  });

  function carregar() {
    const ids = favoritos.ids();
    $('#qtd-favoritos').text(ids.length ? `(${ids.length})` : '');
    $('#favoritos-vazio').prop('hidden', ids.length > 0);
    if (!ids.length) { $('#lista-favoritos').empty(); return; }
    $('#lista-favoritos').html(RS.esqueletosCards(Math.min(ids.length, 8)));
    api('GET', '/api/produtos', { ids: ids.join(','), limite: 48 }).then(r => {
      // Mantém a ordem da lista (mais recentes primeiro); produtos que saíram do catálogo somem.
      const porId = new Map(r.produtos.map(p => [p.id, p]));
      const lista = ids.map(id => porId.get(id)).filter(Boolean);
      registrarProdutos(lista);
      $('#lista-favoritos').html(lista.map(p => `<div class="col">${cardProduto(p)}</div>`).join(''));
      $('#favoritos-vazio').prop('hidden', lista.length > 0);
      $('#qtd-favoritos').text(lista.length ? `(${lista.length})` : '');
    }).catch(err => $('#lista-favoritos').html(`<div class="col-12"><div class="alert alert-danger">${RS.esc(err.erro)}</div></div>`));
  }

  // Ao desmarcar o coração aqui, o card sai da lista.
  $(document).on('favoritos:alterado', carregar);
  carregar();
});
