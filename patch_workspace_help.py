"""Keep the pinned JupyterLite credits and kernel help inside the WebOS notebook."""
import hashlib
from pathlib import Path


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Review the pinned notebook Help implementation')
    return source.replace(old, new)


def checked_source(root, name, digest):
    path = root / name
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError('Unexpected pinned JupyterLite input: ' + name)
    return path, data.decode('utf-8')


def patch(root):
    root = Path(root)
    path, source = checked_source(
        root, 'build/5754.bf44f79.js',
        'bb67415d9dd8a06f6525c43ca43c8f26f827e856e0c38959afd57d8c715c479d',
    )
    start = ',r=k().createElement("span",{className:"jp-About-externalLinks"}'
    end = ',o=k().createElement("span",{className:"jp-About-copyright"}'
    if source.count(start) != 1 or source.count(end) != 1:
        raise ValueError('Review the JupyterLite About dialog')
    controls = source[source.index(start):source.index(end)]
    destinations = (
        'https://github.com/jupyterlite/jupyterlite/graphs/contributors',
        'https://github.com/jupyterlite/jupyterlite',
    )
    if controls.count('href:') != 2 or not all(f'href:"{url}"' in controls for url in destinations):
        raise ValueError('Review the project controls in the JupyterLite About dialog')
    about = source.replace(controls, '')
    about = replace_once(about, '{className:"jp-About-body"},r,o)', '{className:"jp-About-body"},o)')
    path.write_text(about, encoding='utf-8')

    path, source = checked_source(
        root, 'extensions/@jupyterlite/pyodide-kernel-extension/static/393.d0cf8b3e64df6b99.js',
        'c0e8b2241160f1f857633bbd6988b2131605e38848f5f3bb1bd1e451cf4a0828',
    )
    source = replace_once(source, 'help_links:[{text:"Python (WASM) Kernel",url:"https://pyodide.org"}]', 'help_links:[]')
    path.write_text(source, encoding='utf-8')


def configure(config):
    """Disable the command in the Help menu and the command palette."""
    disabled = config.setdefault('disabledExtensions', [])
    forum = '@jupyterlab/help-extension:jupyter-forum'
    if forum not in disabled:
        disabled.append(forum)
