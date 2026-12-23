// Each Notion block is its own paragraph. Treat the page as one draft so
// underlines stay visible while the writer moves between blocks.
if (['www.notion.so', 'app.notion.com'].includes(location.hostname)) createSpellitEditor({
  app: 'Notion',
  editor: '.notion-page-content',
  blocks: '[contenteditable="true"][data-content-editable-leaf="true"]',
  excluded: '.notion-code-block, .notion-equation-block, [aria-hidden="true"], [hidden], script, style',
  equations: '.notion-text-equation-token',
  locked: '[contenteditable="false"]'
});
