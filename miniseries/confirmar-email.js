(() => {
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  const form = document.querySelector('form');
  const input = form.querySelector('input');
  const button = form.querySelector('button');
  const notice = document.querySelector('#notice');
  const invalid = 'Link inválido, expirado ou já usado. Entre com sua senha para continuar ou solicitar outra confirmação.';
  if (window.top !== window.self || !/^[a-f0-9]{48}\.[a-f0-9]{64}$/.test(token)) {
    notice.textContent = invalid;
    return;
  }
  form.hidden = false;
  const request = async (path, options = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch('https://api.shortflix.com.br/web-api/v1/auth/' + path, {
        ...options, signal: controller.signal, cache: 'no-store', redirect: 'error',
        credentials: 'include', referrerPolicy: 'no-referrer'
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      return data;
    } finally { clearTimeout(timer); }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    notice.textContent = 'Confirmando seu e-mail…';
    try {
      const {csrf_token} = await request('csrf');
      const result = await request('email/link', {
        method: 'POST', headers: {'Content-Type':'application/json','X-CSRF-Token':csrf_token},
        body: JSON.stringify({token, email: input.value.trim()})
      });
      if (!result.can_purchase) throw new Error('unavailable');
      form.hidden = true;
      notice.textContent = 'E-mail confirmado! Voltando à Shortflix…';
      const target = /^#\/(catalogo|serie\/mini_[a-f0-9]{12})$/.test(result.return_to) ? result.return_to : '#/catalogo';
      location.replace('./' + target);
    } catch (error) {
      if (error.message === 'link_email_required') {
        notice.textContent = input.required ? 'Confira o e-mail usado no cadastro.' : 'Você abriu o link em outro navegador. Informe o e-mail que recebeu a mensagem para continuar.';
        input.parentElement.hidden = false;
        input.required = true;
        input.focus();
      } else if (['invalid_otp','expired_otp','verification_context_expired'].includes(error.message)) {
        form.hidden = true;
        notice.textContent = invalid;
      } else {
        notice.textContent = 'Não foi possível confirmar agora. Tente novamente ou digite o código de seis dígitos na tela do cadastro.';
      }
      button.disabled = false;
    }
  };
})();
