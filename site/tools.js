/*
 * The list of Drgn_Lrd's 3D printing tools, shared by the site menu (nav.js)
 * and the home page. Add a tool here and it shows up in the menu on every
 * page at once. "repo" is both the GitHub repo name and the folder the tool
 * is served from (drgn-lrd.github.io/<repo>/).
 *
 * "status" lists the pills shown beside a tool in the menu, on the home page
 * and on the tool's own page. The kinds are defined once in "statuses":
 * tone ok is green, caution is lemon yellow, steel is brushed steel.
 */
window.DRGN_TOOLS = {
  owner: 'Drgn-Lrd',
  statuses: {
    available: { label: 'Available', tone: 'ok', title: 'Ready to use now' },
    adding: { label: 'Adding features', tone: 'steel', title: 'Works today, with more on the way' },
    progress: { label: 'In progress', tone: 'caution', title: 'Still being built; parts may change' },
  },
  groups: [
    {
      id: 'forges',
      name: 'Forges',
      blurb: 'Generators that build a printable part from your measurements.',
      tools: [
        { repo: 'BracketForge', name: 'BracketForge', line: 'Wall brackets for network gear and mini PCs', status: ['available', 'adding'] },
        { repo: 'SwitchForge', name: 'SwitchForge', line: 'Switch locks and labeled wall plates, keystone too', status: ['available', 'adding'] },
      ],
    },
    {
      id: 'optimizers',
      name: 'Optimizers',
      blurb: 'Tools that open a model you already have and make it print better.',
      tools: [
        { repo: 'PrintOptimizer', name: 'PrintOptimizer', line: 'Find and fix the parts of a model that print badly', status: ['progress'] },
        { repo: 'MeshPainter', name: 'MeshPainter', line: 'Multi-color painting for STL and 3MF models', status: ['progress'] },
      ],
    },
  ],
};
