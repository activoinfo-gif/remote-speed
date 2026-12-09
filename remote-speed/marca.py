#!/usr/bin/env python3
"""Aplica a marca Remote Speed no codigo-fonte antes de compilar.

Roda no GitHub Actions logo depois do checkout (com submodulos).
Mantem o codigo do repositorio igual ao original do RustDesk, o que facilita
puxar atualizacoes de seguranca do projeto original.

Licenca: este programa e um trabalho derivado do RustDesk (AGPL-3.0).
O aviso de copyright original e o link para o codigo-fonte ficam na tela "Sobre".
"""
import re
import shutil
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
MARCA = Path(__file__).resolve().parent / "marca"

APP = "RemoteSpeed"            # nome tecnico: pasta, servico, registro (sem espaco)
NOME = "Remote Speed"          # nome que o cliente ve
EMPRESA = "RN InfoCell"
DOMINIO = "remoto.rninfocell.com.br"
CHAVE = "GjCaJjmjepOswWfecFrd4iT+sGfUIMZzkIlm6BQwtC0="
SITE = f"https://{DOMINIO}"
CODIGO = "https://github.com/activoinfo-gif/remote-speed"

erros = []


def ler(p):
    with open(p, encoding="utf-8", newline="") as f:
        return f.read()


def gravar(p, s):
    with open(p, "w", encoding="utf-8", newline="") as f:
        f.write(s)


def troca(caminho, antigo, novo, obrigatorio=True, todas=False):
    p = RAIZ / caminho
    s = ler(p)
    if antigo not in s and "\n" in antigo and "\r\n" in s:
        # checkout no Windows usa CRLF
        antigo, novo = antigo.replace("\n", "\r\n"), novo.replace("\n", "\r\n")
    if antigo not in s:
        if novo in s:
            return  # ja aplicado
        if obrigatorio:
            erros.append(f"{caminho}: nao achei {antigo!r}")
        return
    s = s.replace(antigo, novo) if todas else s.replace(antigo, novo, 1)
    gravar(p, s)


def troca_re(caminho, padrao, novo):
    p = RAIZ / caminho
    s = ler(p)
    s2, n = re.subn(padrao, novo, s)
    if n == 0 and novo not in s:
        erros.append(f"{caminho}: padrao nao encontrado {padrao!r}")
    gravar(p, s2)


# 1) Nome do aplicativo, servidor e chave (biblioteca hbb_common)
cfg = "libs/hbb_common/src/config.rs"
troca(cfg, 'RwLock::new("RustDesk".to_owned())', f'RwLock::new("{APP}".to_owned())')
troca_re(cfg, r'pub const RENDEZVOUS_SERVERS: &\[&str\] = &\[[^\]]*\];',
         f'pub const RENDEZVOUS_SERVERS: &[&str] = &["{DOMINIO}"];')
troca_re(cfg, r'pub const RS_PUB_KEY: &str = "[^"]*";', f'pub const RS_PUB_KEY: &str = "{CHAVE}";')
# Tema escuro como padrao (o cliente ainda pode trocar nas configuracoes)
troca(cfg,
      'pub static ref DEFAULT_LOCAL_SETTINGS: RwLock<HashMap<String, String>> = Default::default();',
      'pub static ref DEFAULT_LOCAL_SETTINGS: RwLock<HashMap<String, String>> = '
      'RwLock::new(HashMap::from([("theme".to_owned(), "dark".to_owned())]));')

# 2) Painel (API) padrao
troca("src/common.rs", '"https://admin.rustdesk.com".to_owned()', f'"{SITE}".to_owned()')

# 2b) Nunca mostrar o aviso de "servidor publico" (o link levava ao site da RustDesk)
troca("src/common.rs",
      'pub fn using_public_server() -> bool {\n    crate::get_custom_rendezvous_server(get_option("custom-rendezvous-server")).is_empty()\n}',
      'pub fn using_public_server() -> bool {\n    false // Remote Speed: sempre usa o servidor proprio\n}')
troca("flutter/lib/desktop/pages/connection_page.dart", 'const url = "https://rustdesk.com/pricing";', 'const url = "' + SITE + '/baixar/";')

# 3) Textos das telas: troca RustDesk so no texto traduzido, nunca na chave
lin = re.compile(r'^(\s*\("(?:[^"\\]|\\.)*",\s*")((?:[^"\\]|\\.)*)("\),?\s*)$')
for f in sorted((RAIZ / "src/lang").glob("*.rs")):
    linhas = ler(f).split("\n")
    for i, l in enumerate(linhas):
        m = lin.match(l)
        if m and "RustDesk" in m.group(2):
            linhas[i] = m.group(1) + m.group(2).replace("RustDesk", NOME) + m.group(3)
    gravar(f, "\n".join(linhas))

# 4) Telas em Flutter
troca("flutter/lib/desktop/widgets/tabbar_widget.dart", '"RustDesk",', f'"{NOME}",')
dsp = "flutter/lib/desktop/pages/desktop_setting_page.dart"
troca(dsp, "launchUrlString('https://rustdesk.com/privacy.html');", f"launchUrlString('{SITE}/baixar/');")
troca(dsp, "launchUrlString('https://rustdesk.com');", f"launchUrlString('{SITE}/baixar/');")
troca(dsp,
      "'Copyright © ${DateTime.now().toString().substring(0, 4)} Purslane Tech Pte. Ltd.\\n$license'",
      "'" + NOME + " © ${DateTime.now().toString().substring(0, 4)} " + EMPRESA + "\\n$license'")
# Credito obrigatorio (AGPL) discreto, em letra pequena, no lugar do slogan
troca(dsp,
      """                          Text(
                            translate('Slogan_tip'),
                            style: TextStyle(
                                fontWeight: FontWeight.w800,
                                color: Colors.white),
                          )""",
      """                          Text(
                            'Código aberto (AGPL-3.0), derivado do RustDesk © Purslane Tech. Fonte: """ + CODIGO.replace("https://", "") + """',
                            style: TextStyle(fontSize: 10, color: Colors.white70),
                          )""")
troca("flutter/lib/desktop/pages/install_page.dart", "'https://rustdesk.com/privacy.html'", f"'{SITE}/baixar/'", todas=True)

# 4b) Titulo da tela Sobre (a chave de traducao tem RustDesk no nome)
troca(dsp, "translate('About RustDesk')", "'Sobre o " + NOME + "'")
troca("flutter/lib/mobile/pages/settings_page.dart", "translate('About RustDesk')", "'Sobre o " + NOME + "'")

# 4c) Tela de conexao: sem "Powered by RustDesk" (o credito fica na tela Sobre) e logo maior
troca("flutter/lib/common.dart",
      'Widget loadPowered(BuildContext context) {\n  if (bind.mainGetBuildinOption(key: "hide-powered-by-me") == \'Y\') {',
      'Widget loadPowered(BuildContext context) {\n  if (true) {')
troca("flutter/lib/common.dart",
      "constraints: BoxConstraints(maxWidth: 300, maxHeight: 60),",
      "constraints: BoxConstraints(maxWidth: 360, maxHeight: 84),")

# 5) Dados do .exe (Propriedades > Detalhes no Windows)
rc = "flutter/windows/runner/Runner.rc"
troca(rc, '"Purslane Tech Pte. Ltd."', f'"{EMPRESA}"')
troca(rc, '"RustDesk Remote Desktop"', f'"{NOME} - Acesso Remoto"')
troca_re(rc, r'VALUE "LegalCopyright", "[^"]*"',
         f'VALUE "LegalCopyright", "{NOME} (c) {EMPRESA} - baseado no RustDesk (AGPL-3.0)"')
troca(rc, 'VALUE "ProductName", "RustDesk"', f'VALUE "ProductName", "{NOME}"')
troca("Cargo.toml", 'ProductName = "RustDesk"', f'ProductName = "{NOME}"')
troca("Cargo.toml", 'FileDescription = "RustDesk Remote Desktop"', f'FileDescription = "{NOME} - Acesso Remoto"')
troca_re("Cargo.toml", r'LegalCopyright = "[^"]*"',
         f'LegalCopyright = "{NOME} (c) {EMPRESA} - baseado no RustDesk (AGPL-3.0)"')

# 6) Icones e logo
copias = {
    "icon.ico": ["res/icon.ico", "res/tray-icon.ico", "flutter/windows/runner/resources/app_icon.ico"],
    "icon.png": ["res/icon.png", "flutter/assets/icon.png"],
    "32x32.png": ["res/32x32.png"],
    "64x64.png": ["res/64x64.png"],
    "128x128.png": ["res/128x128.png"],
    "128x128@2x.png": ["res/128x128@2x.png"],
    "logo.png": ["flutter/assets/logo.png"],
}
for origem, destinos in copias.items():
    for d in destinos:
        shutil.copyfile(MARCA / origem, RAIZ / d)

if erros:
    print("ERROS ao aplicar a marca:")
    for e in erros:
        print(" -", e)
    sys.exit(1)
print(f"Marca {NOME} aplicada.")
