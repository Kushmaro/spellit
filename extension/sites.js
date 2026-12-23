// Docs and Gmail come with the extension. Optional sites stay off, and
// Chrome grants no access, until the user turns them on in Settings.
export const sites = {
  docs: { name: 'Google Docs', short: 'Docs', urls: ['https://docs.google.com/document/'], target: 'Original' },
  gmail: { name: 'Gmail', urls: ['https://mail.google.com/mail/'], target: 'Original' },
  linkedin: { name: 'LinkedIn', urls: ['https://www.linkedin.com/'], target: 'Social', script: 'linkedin.js' },
  github: { name: 'GitHub', urls: ['https://github.com/'], target: 'Technical', script: 'github.js' },
  notion: { name: 'Notion', urls: ['https://www.notion.so/', 'https://app.notion.com/'], target: 'Original', script: 'notion.js' }
};
export const ids = Object.keys(sites);
export const optional = ids.filter(id => sites[id].script);
export const siteOf = url => ids.find(id => sites[id].urls.some(prefix => url?.startsWith(prefix)));
export const patterns = id => sites[id].urls.map(url => url + '*');
