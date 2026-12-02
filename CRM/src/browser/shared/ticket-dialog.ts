const detailPath = /^\/detalle_ticket\/\d+\/?$/;

export function initializeTicketDialog() {
  if (window.parent !== window || !window.HTMLDialogElement) return;

  let dialog: HTMLDialogElement | undefined;
  let frame: HTMLIFrameElement | undefined;
  let trigger: HTMLAnchorElement | undefined;
  let changed = false;
  let closing = false;

  function close() {
    if (!dialog?.open || closing) return;
    const content = frame?.contentWindow;
    if (content && !content.dispatchEvent(new Event('ticket-dialog:request-close', { cancelable: true }))) return;
    closing = true;
    dialog.classList.add('is-closing');
    window.setTimeout(() => {
      dialog?.close();
      dialog?.remove();
      dialog = undefined;
      frame = undefined;
      closing = false;
      document.body.classList.remove('ticket-dialog-open');
      trigger?.focus();
      if (changed) location.reload();
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160);
  }

  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
    if (event.data === 'crm:close-ticket') close();
    if (event.data === 'crm:ticket-changed') changed = true;
  });

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!link || link.origin !== location.origin || !detailPath.test(link.pathname) || link.hasAttribute('download') || dialog?.open) return;
    event.preventDefault();
    trigger = link;
    changed = false;

    dialog = document.createElement('dialog');
    dialog.className = 'ticket-dialog';
    dialog.setAttribute('aria-labelledby', 'ticket-dialog-title');
    const bar = document.createElement('header');
    bar.className = 'ticket-dialog-bar';
    const title = document.createElement('h2');
    title.id = 'ticket-dialog-title';
    title.textContent = 'Ticket #' + link.pathname.split('/').filter(Boolean).at(-1);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-outline-secondary';
    button.textContent = 'Cerrar detalle';
    button.addEventListener('click', close);
    bar.append(title, button);

    frame = document.createElement('iframe');
    frame.title = 'Detalle del servicio ' + title.textContent;
    frame.src = link.href;
    frame.addEventListener('load', () => {
      if (frame?.contentDocument) return;
      const fallback = document.createElement('a');
      fallback.className = 'btn btn-outline-secondary';
      fallback.href = link.href;
      fallback.textContent = 'Abrir detalle en esta página';
      fallback.addEventListener('click', event => event.stopPropagation());
      frame?.replaceWith(fallback);
      frame = undefined;
    });
    dialog.append(bar, frame);
    dialog.addEventListener('cancel', cancel => { cancel.preventDefault(); close(); });
    document.body.append(dialog);
    document.body.classList.add('ticket-dialog-open');
    dialog.showModal();
    button.focus();
  });
}
