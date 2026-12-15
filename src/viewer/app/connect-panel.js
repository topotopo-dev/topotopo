// The same connection instructions on the web page and in the editor.
export const CONNECT_TITLE = 'Build with an AI agent';
const escape = (text) => text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

// TOML basic strings share JSON's quoting of double quotes, backslashes and control characters.
export function codexConfig({ command, args }) {
  const quote = value => JSON.stringify(value).replaceAll('\u007f', '\\u007f');
  return ['[mcp_servers.topotopo]', 'command = ' + quote(command), 'args = [' + args.map(quote).join(', ') + ']'].join('\n');
}

export function connectionPanel(info, onWeb = false) {
  const heading = onWeb ? 'h1' : 'h2';
  return `<section class="agent-panel" aria-label="${CONNECT_TITLE}">
  <${heading} class="agent-title">${CONNECT_TITLE}</${heading}>
  <p>Connect an agent, describe what to build in its chat and watch the model update in the editor.</p>
  <h3>Codex</h3>
  <p>Add this block to <code>.codex/config.toml</code> in ${info.forPackage ? 'this package folder' : 'a project you trust'}. If a TopoTopo entry already exists, update it instead of adding a second one.</p>
  <div class="agent-code"><pre><code>${escape(codexConfig(info.server))}</code></pre><button type="button" data-agent-copy aria-label="Copy Codex configuration">Copy</button></div>
  <p>Open the trusted project in Codex and check that TopoTopo appears in its MCP servers.</p>
  <h3>Claude Code</h3>
  <div class="agent-code"><pre><code>${escape(info.commandLine)}</code></pre><button type="button" data-agent-copy aria-label="Copy Claude Code command">Copy</button></div>
  ${info.forPackage ? '<p>Run this command and start Claude Code in this package folder.</p>' : '<p>Run this where you’ll start Claude Code. TopoTopo uses a topotopo subfolder there.</p>'}
  ${info.addKey ? '<button class="agent-add" type="button">Add to Claude Code</button><p class="agent-result" role="status"></p>' : ''}
  <details>
    <summary>Other MCP clients</summary>
    <div class="agent-code"><pre><code>${escape(JSON.stringify({ mcpServers: { topotopo: info.server } }, null, 2))}</code></pre><button type="button" data-agent-copy aria-label="Copy MCP configuration">Copy</button></div>
  </details>
  <h3>Then ask</h3>
  <ul>
    <li>Put a stone arch from topotopo/architecture at the center.</li>
    <li>Make a small forest using the forest patch from topotopo/nature.</li>
  </ul>
</section>`;
}

export function wireConnectionPanel(host, addKey) {
  for (const button of host.querySelectorAll('[data-agent-copy]')) {
    const code = button.previousElementSibling;
    let timer;
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        button.textContent = 'Copied';
      } catch {
        button.textContent = 'Could not copy';
      }
      clearTimeout(timer);
      timer = setTimeout(() => { button.textContent = 'Copy'; }, 1500);
    };
  }
  const add = host.querySelector('.agent-add');
  if (!add) return;
  const status = host.querySelector('.agent-result');
  add.onclick = async () => {
    add.disabled = true;
    status.textContent = 'Setting up TopoTopo for Claude Code…';
    try {
      const response = await fetch('/api/connect/claude', { method: 'POST', headers: { 'x-topotopo-connect': addKey } });
      status.textContent = (await response.json()).message ?? 'Could not reach the editor. Try again.';
    } catch {
      status.textContent = 'Could not reach the editor. Try again.';
    } finally { add.disabled = false; }
  };
}
