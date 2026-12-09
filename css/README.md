# CSS Assets

## `github-markdown.min.css`

Downloaded from Cloudflare cdnjs for local Pandoc/Markdown previews.

- Package: `github-markdown-css`
- Version: `5.8.1`
- Source URL: `https://cdnjs.cloudflare.com/ajax/libs/github-markdown-css/5.8.1/github-markdown.min.css`
- Local path: `$DOTFILES/css/github-markdown.min.css`

## `github-markdown-pandoc.css`

Small local override for Pandoc-generated HTML. The upstream
`github-markdown-css` package expects rendered Markdown to live inside
`.markdown-body`, but it does not set the GitHub-like page width/padding by
itself.

- Local path: `$DOTFILES/css/github-markdown-pandoc.css`
- Adds GitHub's typical `max-width: 980px`, centered layout, and `45px` page
  padding for `.markdown-body`.

Example usage:

```bash
GH_MD_CSS="$DOTFILES/css/github-markdown.min.css"
GH_PANDOC_CSS="$DOTFILES/css/github-markdown-pandoc.css"
auto-pandoc calc-liq.md -s --katex \
  --css "$GH_MD_CSS" \
  --css "$GH_PANDOC_CSS" \
  -o index.html
```

## `markdown-preview.html`

Template for the live previewer `markdown-preview`
(`bun install -g @mryhryki/markdown-preview`). It matches the default
GitHub look, but shows YAML frontmatter as a metadata table under the first
h1 instead of rendering it as a heading.

Agent skill `ud` has `scripts/md-preview.ts`, which wraps both previews
(see its `workflows/md-preview.md`):

```bash
~/boku/priv-skills/ud/scripts/md-preview.ts FILE.md          # self-contained HTML, opened
~/boku/priv-skills/ud/scripts/md-preview.ts FILE.md --live   # live reload with this template
~/boku/priv-skills/ud/scripts/md-preview.ts [DIR] --browse    # browse a tree: links, breadcrumbs
```
