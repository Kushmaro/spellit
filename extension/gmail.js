// Gmail creates compose windows and inline replies after page load. Match
// the editor itself, independent of the user's language or mailbox route.
if (location.href.startsWith('https://mail.google.com/mail/')) createSpellitEditor({
  app: 'Gmail',
  editor: 'div[contenteditable="true"][role="textbox"].Am.Al.editable',
  excluded: [
    '.gmail_quote', '.gmail_quote_container', '.gmail_attr', '.gmail_extra', 'blockquote',
    '.gmail_signature', '[data-smartmail="gmail_signature"]', '.ajR', '.ajT',
    '[contenteditable="false"]', '[aria-hidden="true"]', '[hidden]', 'script', 'style'
  ].join(',')
});
