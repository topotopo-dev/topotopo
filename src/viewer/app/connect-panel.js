// The same connection instructions on the web page and in the editor.
export const CONNECT_TITLE = 'Build with an AI agent';
const escape = (text) => text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

export function connectionPanel(info, onWeb = false) {
  const heading = onWeb ? 'h1' : 'h2';
  return `<section class="agent-panel" aria-label="${CONNECT_TITLE}">
  <${heading} class="agent-title">${CONNECT_TITLE}</${heading}>
  <p>TopoTopo builds what your AI agent asks for. Connect an agent once, then ask it in its chat and watch the result live in the package editor.</p>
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
