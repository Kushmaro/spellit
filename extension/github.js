// Only Markdown fields for issues, pull requests, comments, discussions and
// releases. Never read other text areas, which can hold code, keys or secrets.
if (location.hostname === 'github.com') createSpellitEditor({
  app: 'GitHub',
  editor: ['textarea.js-comment-field', 'textarea[aria-label="Markdown value"]', 'textarea[name$="[body]"]']
    .map(selector => selector + ':not([readonly], [disabled])').join(','),
  excluded: '[hidden]'
});
