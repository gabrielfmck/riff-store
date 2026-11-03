/* Controlador da página campanha.html.
 * Mostra a campanha (nome, desconto, contagem até o fim real) e os produtos que ela alcança.
 * Fora do período, a página informa as datas e não exibe produtos nem preços da campanha.
 */
$(function () {
  const { api, esc, data, parametro, montarContagem, cardProduto, registrarProdutos } = RS;
  const slug = parametro('slug');
  let pagina = 1;

  if (!slug) return foraDoAr({ erro: 'Campanha não encontrada.' });

  function foraDoAr(err) {
    $('#campanha-fora').prop('hidden', false);
    $('#campanha-fora-titulo').text(err.nome ? `${err.nome} não está no ar` : 'Campanha não encontrada');
    $('#campanha-fora-texto').text(err.situacao === 'agendada'
      ? `Ela começa em ${data(err.inicio)}. Até lá, confira as ofertas que já estão valendo.`
      : err.situacao === 'encerrada' ? `Ela terminou em ${data(err.fim)}. Confira as ofertas que estão valendo agora.` : err.erro);
  }

  api('GET', `/api/campanhas/${encodeURIComponent(slug)}`).then(c => {
    document.title = `${c.nome} | Riff Store`;
    $('#campanha-alcance').text(c.alcance);
    $('#campanha-nome').text(c.nome);
    $('#campanha-percentual').text(`${c.percentual}% off`);
    $('#campanha-descricao').text(c.descricao || '');
    if (c.banner) $('#campanha-fundo').css('background-image', `url("${new URL(c.banner, location.href).href}")`);
    // Quando a campanha termina, a página recarrega e passa a mostrar que ela saiu do ar.
    montarContagem($('#campanha-contagem'), c.fim, () => setTimeout(() => location.reload(), 1500));
    $('#campanha-topo, #campanha-produtos').prop('hidden', false);
    carregar(true);
  }).catch(err => foraDoAr(err.dados && err.dados.situacao ? err.dados : err));

  function carregar(reiniciar) {
    if (reiniciar) { pagina = 1; $('#campanha-grade').html(RS.esqueletosCards(8)); }
    api('GET', '/api/produtos', { campanha: slug, ordem: $('#campanha-ordem').val(), pagina, limite: 12 }).then(r => {
      registrarProdutos(r.produtos);
      const html = r.produtos.map(p => `<div class="col">${cardProduto(p, { contagem: false })}</div>`).join('');
      if (reiniciar) $('#campanha-grade').html(html || '<p class="text-secondary">Nenhum produto nesta campanha.</p>');
      else $('#campanha-grade').append(html);
      $('#campanha-total').text(`${r.total} ${r.total === 1 ? 'produto' : 'produtos'} com desconto`);
      $('#campanha-mais').prop('hidden', r.pagina >= r.paginas);
    }).catch(err => $('#campanha-grade').html(`<div class="alert alert-danger">${esc(err.erro)}</div>`));
  }
  $('#campanha-ordem').on('change', () => carregar(true));
  $('#campanha-mais').on('click', () => { pagina += 1; carregar(false); });
});
