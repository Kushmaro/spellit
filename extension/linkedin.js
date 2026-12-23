// Posts, comments, articles and messages are all labeled text boxes.
if (location.hostname === 'www.linkedin.com') createSpellitEditor({
  app: 'LinkedIn',
  editor: '[contenteditable="true"][role="textbox"], .ql-editor[contenteditable="true"]',
  excluded: '[aria-hidden="true"], [hidden], pre, script, style',
  locked: '[contenteditable="false"], .ql-mention, [data-mention], a[href*="/in/"], a[href*="/company/"]'
});
