/* Controlador da página recuperar-senha.html.
 * Sem token na URL, pede o link de redefinição; com ?token=, grava a nova senha.
 */
// Recuperação de senha: pede o link (etapa 1) ou grava a nova senha (etapa 2, com ?token=)
$(function () {
  const token = RS.parametro('token');
  if (token) {
    $('#etapa-pedir').prop('hidden', true);
    $('#etapa-redefinir').prop('hidden', false);
  }

  $('#form-pedir').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    RS.limparErros($f);
    const email = $('#rec-email').val().trim();
    if (!RS.regex.email.test(email)) return RS.mostrarErros($f, { email: 'Informe um e-mail válido.' });
    const $btn = $f.find('button').prop('disabled', true);
    RS.api('POST', '/api/auth/recuperar', { email })
      .then(r => {
        $('#email-simulado').prop('hidden', false);
        $('#msg-enviado').text(r.mensagem);
        if (r.linkSimulado) {
          $('#link-simulado').attr('href', r.linkSimulado);
          $('#caixa-email').prop('hidden', false);
        }
      })
      .catch(err => RS.aviso(err.erro, 'erro'))
      .finally(() => $btn.prop('disabled', false));
  });

  // Confere a senha e a confirmação antes de enviar o token e a nova senha à API.
  $('#form-redefinir').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    RS.limparErros($f);
    const senha = $('#nova-senha').val();
    const erros = {};
    if (senha.length < 6) erros.senha = 'A senha deve ter pelo menos 6 caracteres.';
    if ($('#nova-senha2').val() !== senha) erros.senha2 = 'As senhas não conferem.';
    if (Object.keys(erros).length) return RS.mostrarErros($f, erros);
    RS.api('POST', '/api/auth/redefinir', { token, senha })
      .then(r => {
        $('#msg-redefinir').attr('class', 'alert alert-success small py-2').html(`${RS.esc(r.mensagem)} <a href="login.html">Ir para o login</a>`).prop('hidden', false);
        $f.find('button[type="submit"]').prop('disabled', true);
      })
      .catch(err => $('#msg-redefinir').attr('class', 'alert alert-danger small py-2').text(err.erro).prop('hidden', false));
  });
});
