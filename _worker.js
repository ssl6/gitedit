export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const clientIp = request.headers.get('cf-connecting-ip') || '127.0.0.1';
    
    if (!globalThis.requestCounts) globalThis.requestCounts = new Map();
    const now = Date.now();
    let ipData = globalThis.requestCounts.get(clientIp) || { count: 0, time: now };
    
    if (now - ipData.time < 60 * 1000) {
      ipData.count++;
      if (ipData.count > 120) {
        return new Response(JSON.stringify({ error: 'Too Many Requests' }), {
          status: 429, headers: { 'Content-Type': 'application/json' }
        });
      }
    } else {
      ipData = { count: 1, time: now };
    }
    globalThis.requestCounts.set(clientIp, ipData);

    const headers = {
      'Authorization': `Bearer ${env.GITHUB_TOKEN}`,
      'User-Agent': 'Cloudflare-Worker-Git-Manager',
      'Accept': 'vnd.github+json'
    };

    if (url.pathname === '/api/user') {
      const ghRes = await fetch('https://api.github.com/user', { headers });
      return new Response(await ghRes.text(), { headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname === '/api/repos') {
      if (request.method === 'POST') {
        const body = await request.json();
        const ghRes = await fetch('https://api.github.com/user/repos', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        return new Response(await ghRes.text(), { headers: { 'Content-Type': 'application/json' } });
      }
      const ghRes = await fetch(`https://api.github.com/user/repos?per_page=100&sort=updated`, { headers });
      return new Response(await ghRes.text(), { headers: { 'Content-Type': 'application/json' } });
    }

    // 删除仓库 API (DELETE /api/repos/:owner/:repo)
    if (url.pathname.startsWith('/api/repos/')) {
      const pathParts = url.pathname.replace('/api/repos/', '').split('/');
      const owner = pathParts[0];
      const repo = pathParts[1];
      if (request.method === 'DELETE' && owner && repo) {
        const ghRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
          method: 'DELETE',
          headers
        });
        return new Response(ghRes.ok ? JSON.stringify({ success: true }) : await ghRes.text(), {
          status: ghRes.status,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }

    // 获取仓库分支列表
    if (url.pathname.startsWith('/api/branches/')) {
      const pathParts = url.pathname.replace('/api/branches/', '').split('/');
      const owner = pathParts[0];
      const repo = pathParts[1];
      const ghRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/branches`, { headers });
      return new Response(await ghRes.text(), { headers: { 'Content-Type': 'application/json' } });
    }

    // 获取提交历史
    if (url.pathname.startsWith('/api/commits/')) {
      const pathParts = url.pathname.replace('/api/commits/', '').split('/');
      const owner = pathParts[0];
      const repo = pathParts[1];
      const branch = url.searchParams.get('ref') || 'main';
      const path = pathParts.slice(2).join('/');
      let ghUrl = `https://api.github.com/repos/${owner}/${repo}/commits?sha=${branch}&per_page=30`;
      if (path) ghUrl += `&path=${encodeURIComponent(path)}`;
      const ghRes = await fetch(ghUrl, { headers });
      return new Response(await ghRes.text(), { headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname.startsWith('/api/contents/')) {
      const pathParts = url.pathname.replace('/api/contents/', '').split('/');
      const owner = pathParts[0];
      const repo = pathParts[1];
      const filePath = pathParts.slice(2).join('/');
      const ref = url.searchParams.get('ref');
      let ghUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`;
      if (ref) ghUrl += `?ref=${encodeURIComponent(ref)}`;
      
      if (request.method === 'GET') {
        const ghRes = await fetch(ghUrl, { headers });
        return new Response(await ghRes.text(), { headers: { 'Content-Type': 'application/json' } });
      }

      if (request.method === 'PUT' || request.method === 'DELETE') {
        const body = await request.json();
        const ghRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`, {
          method: request.method,
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        return new Response(await ghRes.text(), { headers: { 'Content-Type': 'application/json' } });
      }
    }

    return new Response(getMainPanel(), {
      headers: { 'Content-Type': 'text/html;charset=UTF-8' }
    });
  }
};

function getMainPanel() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8"><title>Cloudflare Git Workspace</title>
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.13/codemirror.min.css">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.13/theme/github-light.min.css">
    <script src="https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.13/codemirror.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.13/mode/javascript/javascript.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.13/mode/xml/xml.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.13/mode/markdown/markdown.min.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; background: #f6f8fa; color: #24292f; display: flex; height: 100vh; overflow: hidden; }
        #sidebar { width: 310px; background: #ffffff; border-right: 1px solid #d0d7de; display: flex; flex-direction: column; }
        #user-profile { padding: 15px; border-bottom: 1px solid #d0d7de; display: flex; align-items: center; gap: 10px; background: #f1f3f5; }
        #user-profile img { width: 32px; height: 32px; border-radius: 50%; }
        .sidebar-header { display: flex; justify-content: space-between; align-items: center; padding: 10px 15px; background: #ffffff; border-bottom: 1px solid #eee; }
        #sidebar h3 { margin: 0; font-size: 14px; color: #57606a; }
        #repo-list { list-style: none; padding: 0; margin: 0; overflow-y: auto; flex: 1; }
        #repo-list li { padding: 10px 15px; border-bottom: 1px solid #eee; font-size: 13px; display: flex; flex-direction: column; gap: 4px; }
        #repo-list li:hover { background: #f0f6fc; }
        .repo-item-main { display: flex; justify-content: space-between; align-items: center; }
        .repo-item-title { display: flex; align-items: center; gap: 8px; font-weight: 500; cursor: pointer; color: #0969da; }
        .repo-item-title:hover { text-decoration: underline; }
        .repo-stats { display: flex; gap: 10px; font-size: 11px; color: #57606a; margin-left: 22px; }
        #main { flex: 1; display: flex; flex-direction: column; background: #ffffff; width: calc(100% - 310px); }
        #toolbar { padding: 12px 20px; background: #f6f8fa; border-bottom: 1px solid #d0d7de; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
        #file-path { flex: 1; font-size: 14px; display: flex; align-items: center; gap: 8px; }
        .breadcrumb-item { cursor: pointer; color: #0969da; }
        .breadcrumb-item:hover { text-decoration: underline; }
        #editor-container { flex: 1; display: flex; flex-direction: column; overflow: hidden; position: relative; }
        .CodeMirror { flex: 1; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 13px; height: 100% !important; }
        #md-preview { display: none; padding: 20px; overflow-y: auto; flex: 1; background: #fff; }
        .btn { padding: 5px 12px; border: 1px solid rgba(27,31,36,0.15); border-radius: 6px; cursor: pointer; font-weight: 500; font-size: 13px; }
        .btn-primary { background: #238636; color: white; border-color: rgba(27,31,36,0.15); }
        .btn-primary:hover { background: #2ea043; }
        .btn-danger { background: #cf222e; color: white; }
        .btn-danger:hover { background: #a40e26; }
        .btn-default { background: #f6f8fa; color: #24292f; }
        .btn-default:hover { background: #f3f4f6; }
        .welcome { padding: 40px; color: #57606a; text-align: center; }
        .list-view { list-style: none; padding: 0; margin: 0; overflow-y: auto; }
        .list-view li { padding: 10px 20px; border-bottom: 1px solid #eaeef2; cursor: pointer; display: flex; align-items: center; gap: 10px; font-size: 14px; }
        .list-view li:hover { background: #f0f6fc; }
        #branch-select { padding: 4px 8px; border-radius: 6px; border: 1px solid #d0d7de; background: #f6f8fa; font-size: 12px; cursor: pointer; }
        #commit-list-view { display: none; flex: 1; overflow-y: auto; padding: 20px; }
        .commit-item { padding: 12px; border-bottom: 1px solid #eaeef2; display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
        .commit-msg { font-weight: 600; color: #1f2328; }
        .commit-meta { color: #57606a; font-size: 12px; }
    </style>
</head>
<body>
    <div id="sidebar">
        <div id="user-profile">
            <img id="user-avatar" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" alt="Avatar">
            <span id="user-name">Loading...</span>
        </div>
        <div class="sidebar-header">
            <h3>📂 我的仓库</h3>
            <button class="btn btn-primary" style="padding: 2px 8px; font-size: 12px;" onclick="createRepo()">+ 新建</button>
        </div>
        <ul id="repo-list">载入中...</ul>
    </div>
    <div id="main">
        <div id="toolbar">
            <span id="file-path">请选择左侧仓库开始</span>
            <select id="branch-select" style="display:none;" onchange="switchBranch(this.value)"></select>
            <button id="commit-history-btn" class="btn btn-default" style="display:none;" onclick="loadCommitHistory()">⌛ 历史记录</button>
            <button id="new-file-btn" class="btn btn-primary" style="display:none;" onclick="createNewFile()">+ 新建文件</button>
            <button id="preview-btn" class="btn btn-default" style="display:none;" onclick="togglePreview()">👀 预览</button>
            <button id="save-btn" class="btn btn-primary" style="display:none;" onclick="saveFile()">💾 提交修改</button>
            <button id="delete-btn" class="btn btn-danger" style="display:none;" onclick="deleteFile()">🗑️ 删除</button>
        </div>
        <div id="editor-container">
            <div id="welcome-msg" class="welcome">请从左侧选择一个仓库，点击进入查看并编辑文件。</div>
            <div id="dir-view" style="display:none; flex:1; overflow-y:auto;"></div>
            <div id="commit-list-view"></div>
            <textarea id="file-content" style="display:none;"></textarea>
            <div id="md-preview"></div>
        </div>
    </div>
<script>
let currentOwner = '', currentRepo = '', currentPath = '', currentSha = '', currentBranch = '';
let editor = null;
let isPreview = false;
let repoCache = {};

function b64EncodeUnicode(str) {
    return btoa(encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, (match, p1) => String.fromCharCode('0x' + p1)));
}
function b64DecodeUnicode(str) {
    return decodeURIComponent(atob(str).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
}

async function init() {
    fetch('/api/user').then(res => res.json()).then(user => {
        document.getElementById('user-avatar').src = user.avatar_url;
        document.getElementById('user-name').innerText = user.login;
    });
    loadRepos();
}

async function loadRepos() {
    const res = await fetch('/api/repos');
    const repos = await res.json();
    const list = document.getElementById('repo-list');
    list.innerHTML = '';
    repos.forEach(r => {
        repoCache[r.name] = r;
        let li = document.createElement('li');
        li.innerHTML = \`
            <div class="repo-item-main">
                <div class="repo-item-title" onclick="selectRepo('\${r.owner.login}', '\${r.name}')"><span>📦</span> \${r.name}</div>
                <button class="btn btn-danger" style="padding: 1px 6px; font-size: 11px;" onclick="deleteRepo('\${r.owner.login}', '\${r.name}')" title="删除仓库">🗑️</button>
            </div>
            <div class="repo-stats">
                <span>⭐ \${r.stargazers_count}</span>
                <span>🔀 \${r.forks_count}</span>
                <span>👁️ \${r.watchers_count}</span>
            </div>
        \`;
        list.appendChild(li);
    });
}

async function createRepo() {
    const repoName = prompt("请输入新仓库名称:");
    if (!repoName) return;
    const isPrivate = confirm("是否设为私有仓库？\\n点击“确定”设为 Private，点击“取消”设为 Public");

    const res = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            name: repoName.trim(),
            private: isPrivate,
            auto_init: true
        })
    });

    if (res.ok) {
        alert('🎉 仓库创建成功！');
        loadRepos();
    } else {
        const err = await res.json();
        alert('❌ 创建失败: ' + (err.message || '未知错误'));
    }
}

async function deleteRepo(owner, repo) {
    const confirmName = prompt(\`⚠️ 警告：此操作不可逆！\\n将会永久删除仓库 \${owner}/\${repo} 及其所有文件。\\n\\n请输入仓库名称以确认删除：\`);
    if (confirmName !== repo) {
        if (confirmName !== null) alert('❌ 仓库名称输入不匹配，已取消删除。');
        return;
    }

    const res = await fetch(\`/api/repos/\${owner}/\${repo}\`, {
        method: 'DELETE'
    });

    if (res.ok) {
        alert('🗑️ 仓库已成功删除！');
        if (currentRepo === repo) {
            currentRepo = '';
            currentOwner = '';
            resetUI();
            document.getElementById('welcome-msg').style.display = 'block';
            document.getElementById('welcome-msg').innerText = '请从左侧选择一个仓库，点击进入查看并编辑文件。';
            document.getElementById('file-path').innerText = '请选择左侧仓库开始';
        }
        loadRepos();
    } else {
        const err = await res.json().catch(() => ({}));
        alert('❌ 删除仓库失败: ' + (err.message || '权限不足或未知错误'));
    }
}

async function selectRepo(owner, repo) {
    currentOwner = owner;
    currentRepo = repo;
    currentPath = '';
    
    const res = await fetch(\`/api/branches/\${owner}/\${repo}\`);
    const branches = await res.json();
    const select = document.getElementById('branch-select');
    select.innerHTML = '';
    if (Array.isArray(branches)) {
        branches.forEach(b => {
            let opt = document.createElement('option');
            opt.value = b.name;
            opt.innerText = b.name;
            select.appendChild(opt);
        });
        currentBranch = repoCache[repo]?.default_branch || (branches[0] ? branches[0].name : 'main');
        select.value = currentBranch;
        select.style.display = 'inline-block';
    } else {
        currentBranch = 'main';
        select.style.display = 'none';
    }
    
    document.getElementById('commit-history-btn').style.display = 'inline-block';
    loadTree(owner, repo, '');
}

async function switchBranch(branchName) {
    currentBranch = branchName;
    loadTree(currentOwner, currentRepo, currentPath);
}

function renderBreadcrumb(owner, repo, path) {
    let parts = path ? path.split('/') : [];
    let html = \`<span class="breadcrumb-item" onclick="loadTree('\${owner}', '\${repo}', '')"><b>\${owner}/\${repo}</b></span>\`;
    let currentAcc = '';
    parts.forEach(p => {
        if(!p) return;
        currentAcc += (currentAcc ? '/' : '') + p;
        html += \` / <span class="breadcrumb-item" onclick="loadTree('\${owner}', '\${repo}', '\${currentAcc}')">\${p}</span>\`;
    });
    document.getElementById('file-path').innerHTML = html;
}

function resetUI() {
    document.getElementById('welcome-msg').style.display = 'none';
    document.getElementById('dir-view').style.display = 'none';
    document.getElementById('commit-list-view').style.display = 'none';
    document.getElementById('md-preview').style.display = 'none';
    document.getElementById('new-file-btn').style.display = 'none';
    document.getElementById('save-btn').style.display = 'none';
    document.getElementById('delete-btn').style.display = 'none';
    document.getElementById('preview-btn').style.display = 'none';
    if(editor) {
        editor.toTextArea();
        editor = null;
    }
    document.getElementById('file-content').style.display = 'none';
    isPreview = false;
}

async function loadTree(owner, repo, path) {
    currentOwner = owner; currentRepo = repo; currentPath = path;
    renderBreadcrumb(owner, repo, path);
    resetUI();
    
    document.getElementById('welcome-msg').style.display = 'block';
    document.getElementById('welcome-msg').innerText = '加载中...';
    document.getElementById('branch-select').style.display = 'inline-block';
    document.getElementById('commit-history-btn').style.display = 'inline-block';

    const res = await fetch(\`/api/contents/\${owner}/\${repo}/\${path}?ref=\${encodeURIComponent(currentBranch)}\`);
    const data = await res.json();
    
    document.getElementById('welcome-msg').style.display = 'none';

    if (Array.isArray(data)) {
        document.getElementById('new-file-btn').style.display = 'inline-block';
        document.getElementById('dir-view').style.display = 'block';
        
        let html = '<ul class="list-view">';
        if (path) {
            let parentPath = path.split('/').slice(0, -1).join('/');
            html += \`<li onclick="loadTree('\${owner}', '\${repo}', '\${parentPath}')">📁 <b>.. (返回上一级)</b></li>\`;
        }
        
        data.sort((a, b) => {
            if (a.type === b.type) return a.name.localeCompare(b.name);
            return a.type === 'dir' ? -1 : 1;
        });

        data.forEach(item => {
            let icon = item.type === 'dir' ? '📁' : '📄';
            html += \`<li onclick="loadTree('\${owner}', '\${repo}', '\${item.path}')">\${icon} \${item.name}</li>\`;
        });
        html += '</ul>';
        document.getElementById('dir-view').innerHTML = html;

    } else if (data && data.type === 'file') {
        currentSha = data.sha;
        let content = '';
        try { content = b64DecodeUnicode(data.content); } catch(e) { content = atob(data.content); }
        
        document.getElementById('save-btn').style.display = 'inline-block';
        document.getElementById('delete-btn').style.display = 'inline-block';
        
        const isMarkdown = path.toLowerCase().endsWith('.md');
        if (isMarkdown) document.getElementById('preview-btn').style.display = 'inline-block';

        let textArea = document.getElementById('file-content');
        textArea.value = content;
        textArea.style.display = 'block';
        
        let mode = 'javascript';
        if (path.endsWith('.html') || path.endsWith('.xml')) mode = 'xml';
        if (isMarkdown) mode = 'markdown';
        
        editor = CodeMirror.fromTextArea(textArea, {
            lineNumbers: true,
            mode: mode,
            theme: 'github-light',
            lineWrapping: true
        });
        editor.setSize("100%", "100%");
    } else {
        document.getElementById('welcome-msg').style.display = 'block';
        document.getElementById('welcome-msg').innerText = '未找到内容或目录为空。';
    }
}

async function loadCommitHistory() {
    resetUI();
    document.getElementById('commit-history-btn').style.display = 'inline-block';
    document.getElementById('branch-select').style.display = 'inline-block';
    document.getElementById('commit-list-view').style.display = 'block';
    document.getElementById('commit-list-view').innerHTML = '<div class="welcome">加载提交历史中...</div>';

    const res = await fetch(\`/api/commits/\${currentOwner}/\${currentRepo}/\${currentPath}?ref=\${encodeURIComponent(currentBranch)}\`);
    const commits = await res.json();

    if (Array.isArray(commits)) {
        let html = '';
        commits.forEach(c => {
            const date = new Date(c.commit.committer.date).toLocaleString();
            html += \`
                <div class="commit-item">
                    <div class="commit-msg">\${escapeHtml(c.commit.message)}</div>
                    <div class="commit-meta">
                        👤 \${c.commit.author.name} | 🕒 \${date} | 🔗 <a href="\${c.html_url}" target="_blank">\${c.sha.substring(0, 7)}</a>
                    </div>
                </div>
            \`;
        });
        document.getElementById('commit-list-view').innerHTML = html || '<div class="welcome">暂无提交记录</div>';
    } else {
        document.getElementById('commit-list-view').innerHTML = '<div class="welcome">获取提交历史失败</div>';
    }
}

function escapeHtml(str) {
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function togglePreview() {
    const previewDiv = document.getElementById('md-preview');
    const previewBtn = document.getElementById('preview-btn');
    if (!isPreview) {
        previewDiv.innerHTML = marked.parse(editor.getValue());
        previewDiv.style.display = 'block';
        editor.getWrapperElement().style.display = 'none';
        previewBtn.innerText = '📝 编辑';
    } else {
        previewDiv.style.display = 'none';
        editor.getWrapperElement().style.display = 'block';
        previewBtn.innerText = '👀 预览';
    }
    isPreview = !isPreview;
}

async function createNewFile() {
    const fileName = prompt("请输入新文件名 (包含后缀):");
    if (!fileName) return;
    const newPath = currentPath ? currentPath + '/' + fileName : fileName;
    
    currentPath = newPath;
    currentSha = '';
    renderBreadcrumb(currentOwner, currentRepo, currentPath);
    resetUI();
    
    document.getElementById('save-btn').style.display = 'inline-block';
    let textArea = document.getElementById('file-content');
    textArea.value = "";
    textArea.style.display = 'block';
    
    editor = CodeMirror.fromTextArea(textArea, { lineNumbers: true, theme: 'github-light' });
    editor.setSize("100%", "100%");
}

async function saveFile() {
    const newContent = editor ? editor.getValue() : document.getElementById('file-content').value;
    const message = prompt("请输入 Commit 提交说明:", currentSha ? "Update file" : "Create new file");
    if (!message) return;

    document.getElementById('save-btn').innerText = '提交中...';
    
    const bodyObj = { message: message, content: b64EncodeUnicode(newContent), branch: currentBranch };
    if (currentSha) bodyObj.sha = currentSha;

    const res = await fetch(\`/api/contents/\${currentOwner}/\${currentRepo}/\${currentPath}\`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj)
    });
    
    document.getElementById('save-btn').innerText = '💾 提交修改';
    
    if (res.ok) {
        const result = await res.json();
        currentSha = result.content.sha;
        alert('🎉 提交成功！');
    } else {
        alert('❌ 提交失败，可能由于并发修改冲突。');
    }
}

async function deleteFile() {
    if (!confirm("⚠️ 确定要从 GitHub 永久删除此文件吗？")) return;
    const message = prompt("请输入删除操作的 Commit 说明:", "Delete file");
    if (!message) return;

    const res = await fetch(\`/api/contents/\${currentOwner}/\${currentRepo}/\${currentPath}\`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: message, sha: currentSha, branch: currentBranch })
    });

    if (res.ok) {
        alert('🗑️ 文件已删除！');
        let parentPath = currentPath.split('/').slice(0, -1).join('/');
        loadTree(currentOwner, currentRepo, parentPath);
    } else {
        alert('❌ 删除失败！');
    }
}

init();
</script>
</body>
</html>`;
}