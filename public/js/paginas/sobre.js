/* Controlador da página sobre.html.
 * Os números da seção "em números" vêm do catálogo real e são animados ao aparecer na tela.
 */
// Atualiza os números com os dados reais do catálogo e anima a contagem quando aparecem na tela
$(function () {
  Promise.all([RS.api('GET', '/api/categorias'), RS.api('GET', '/api/bandas')]).then(([cats, bandas]) => {
    $('[data-contar]').eq(0).attr('data-contar', cats.reduce((s, c) => s + c.total, 0));
    $('[data-contar]').eq(1).attr('data-contar', bandas.length);
    $('[data-contar]').eq(2).attr('data-contar', cats.length);
  }).catch(() => {}).finally(() => {
    // Sem animação (ou sem IntersectionObserver), os números aparecem direto no valor final.
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      $('[data-contar]').each((i, el) => $(el).text($(el).attr('data-contar')));
      return;
    }
    const observador = new IntersectionObserver(entradas => {
      entradas.forEach(e => {
        if (!e.isIntersecting) return;
        const $n = $(e.target);
        const fim = Number($n.attr('data-contar'));
        $({ v: 0 }).animate({ v: fim }, { duration: 1200, step: v => $n.text(Math.round(v)), complete: () => $n.text(fim) });
        observador.unobserve(e.target);
      });
    });
    $('[data-contar]').each((i, el) => observador.observe(el));
  });
});
