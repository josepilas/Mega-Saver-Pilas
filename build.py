#!/usr/bin/env python3
"""
MegaSaverPilas — build.py
-------------------------
Empacota a extensão sem ferramentas externas (zero build de npm):

  1. limpa dist/
  2. copia manifest.json, vendor/wa-js, assets/, páginas (popup, harness)
     e o service worker
  3. concatena vendors (JSZip + lamejs) + módulos src/content/ em
     dist/content.bundle.js (script clássico — mundo ISOLATED)
  4. gera dist/test-bundle.js (mesmos módulos + samples + test-runner)
  5. valida manifest.json e paridade de protocolo
  6. gera o ZIP instalável em download/
"""

import json
import os
import shutil
import sys
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, 'dist')
DOWNLOAD = '/home/z/my-project/download'
VENDOR_JSZIP = os.path.join(ROOT, 'vendor/jszip/jszip.min.js')
VENDOR_LAME = os.path.join(ROOT, 'vendor/lamejs/lame.min.js')

CONTENT_EXCLUDE = {'00-boot.js', '99-main.js', 'test-runner.js', 'test-samples.js'}


def log(msg):
    print('[build] ' + msg)


def clean():
    if os.path.isdir(DIST):
        shutil.rmtree(DIST)
    os.makedirs(DIST, exist_ok=True)


def content_module_files():
    """Arquivos de módulo MSP em ordem alfabética estável (deps são lazy)."""
    out = []
    for base, _dirs, files in os.walk(os.path.join(ROOT, 'src/content')):
        for f in sorted(files):
            if not f.endswith('.js'):
                continue
            if f in CONTENT_EXCLUDE:
                continue
            out.append(os.path.join(base, f))
    return sorted(out)


def read(path):
    with open(path, 'r', encoding='utf-8') as fh:
        return fh.read()


def concat(files, dest, header):
    parts = []
    if header:
        parts.append(header)
    for f in files:
        parts.append('\n/* ===== %s ===== */\n' % os.path.relpath(f, ROOT))
        parts.append(read(f).rstrip() + '\n')
    with open(dest, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(parts))
    log('bundle: %s (%d arquivos, %.1f KB)' % (
        os.path.relpath(dest, ROOT), len(files), os.path.getsize(dest) / 1024))


def build_content_bundle():
    files = (
        [VENDOR_JSZIP, VENDOR_LAME,
         os.path.join(ROOT, 'src/content/00-boot.js')]
        + content_module_files()
        + [os.path.join(ROOT, 'src/content/99-main.js')]
    )
    concat(files, os.path.join(DIST, 'content.bundle.js'), None)


def build_test_bundle():
    files = (
        [VENDOR_JSZIP, VENDOR_LAME,
         os.path.join(ROOT, 'src/content/00-boot.js')]
        + content_module_files()
        + [os.path.join(ROOT, 'src/content/test-samples.js'),
           os.path.join(ROOT, 'src/content/test-runner.js')]
    )
    header = '/* MegaSaverPilas — test bundle (auto-teste do pipeline) */\n'
    concat(files, os.path.join(DIST, 'test-bundle.js'), header)


def copy_static():
    shutil.copy(os.path.join(ROOT, 'manifest.json'), DIST)

    # vendor: apenas o wa-js entra como arquivo (script MAIN world)
    shutil.copytree(
        os.path.join(ROOT, 'vendor/wa-js'),
        os.path.join(DIST, 'vendor/wa-js'))

    shutil.copytree(
        os.path.join(ROOT, 'assets'),
        os.path.join(DIST, 'assets'))

    # páginas + background + bridge + shared + css
    for rel in [
        'src/background/service-worker.js',
        'src/background/offscreen.html',
        'src/background/offscreen.js',
        'src/bridge/main-world-bridge.js',
        'src/shared/protocol-es.js',
        'src/ui/popup.html',
        'src/ui/popup.js',
        'src/ui/popup.css',
        'src/ui/content.css',
        'src/ui/test-harness.html',
    ]:
        dest = os.path.join(DIST, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copy(os.path.join(ROOT, rel), dest)

    # documentação dentro do pacote
    for name in ('README.txt', 'INSTALAR.md'):
        path = os.path.join(ROOT, name)
        if os.path.isfile(path):
            shutil.copy(path, os.path.join(DIST, name))


def validate():
    with open(os.path.join(DIST, 'manifest.json'), encoding='utf-8') as fh:
        manifest = json.load(fh)

    problems = []
    for path in [manifest['background']['service_worker']]:
        if not os.path.isfile(os.path.join(DIST, path)):
            problems.append('faltando: ' + path)

    for cs in manifest['content_scripts']:
        for js in cs['js']:
            if not os.path.isfile(os.path.join(DIST, js)):
                problems.append('faltando: ' + js)
        for css in cs.get('css', []):
            if not os.path.isfile(os.path.join(DIST, css)):
                problems.append('faltando: ' + css)

    for icon in manifest['icons'].values():
        if not os.path.isfile(os.path.join(DIST, icon)):
            problems.append('faltando: ' + icon)

    if manifest['action']['default_popup'] and not os.path.isfile(
            os.path.join(DIST, manifest['action']['default_popup'])):
        problems.append('faltando: popup')

    # paridade de protocolo (bundle x ES module)
    protocol_bundle = read(os.path.join(ROOT, 'src/content/shared/protocol.js'))
    protocol_es = read(os.path.join(ROOT, 'src/shared/protocol-es.js'))
    for token in ['SW_PING', 'CTX_GET_STATUS', 'MODE_FULL', 'MODE_COMBINED_VIDEO',
                  'SW_UPLOAD_GOFILE', 'EXT_VERSION']:
        if token not in protocol_bundle or token not in protocol_es:
            problems.append('protocolo dessincronizado: ' + token)

    # versões consistentes (manifest x protocolo)
    if manifest['version'] not in protocol_bundle:
        problems.append('versão do manifest não reflete o protocolo: ' + manifest['version'])

    if problems:
        for p in problems:
            log('ERRO: ' + p)
        sys.exit(1)
    log('validação do manifest: OK')


def package():
    os.makedirs(DOWNLOAD, exist_ok=True)
    zip_path = os.path.join(DOWNLOAD, 'MegaSaverPilas-0.3.1.zip')
    if os.path.exists(zip_path):
        os.remove(zip_path)

    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for base, _dirs, files in os.walk(DIST):
            for f in sorted(files):
                full = os.path.join(base, f)
                rel = os.path.relpath(full, DIST)
                zf.write(full, os.path.join('MegaSaverPilas', rel))

    size = os.path.getsize(zip_path) / 1024
    log('ZIP criado: %s (%.1f KB)' % (zip_path, size))
    return zip_path


def main():
    clean()
    copy_static()
    build_content_bundle()
    build_test_bundle()
    validate()
    package()
    log('concluído.')


if __name__ == '__main__':
    main()
