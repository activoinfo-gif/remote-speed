# Remote Speed

Acesso remoto da RN InfoCell, baseado no [RustDesk](https://github.com/rustdesk/rustdesk) (licença AGPL-3.0).

## Como gerar o instalador

1. No GitHub, abra **Actions** > **Remote Speed - instalador Windows** > **Run workflow**.
2. Em uns 40 a 60 minutos, o `RemoteSpeed.msi` e o `RemoteSpeed.exe` aparecem em **Releases**.

## Como funciona a marca

O código do projeto original fica intacto. Na hora de compilar, o `remote-speed/marca.py`:

- troca o nome para RemoteSpeed (pasta, serviço, registro) e "Remote Speed" nas telas;
- grava o servidor `remoto.rninfocell.com.br` e a chave pública;
- aponta o painel para `https://remoto.rninfocell.com.br`;
- troca ícones, logo e os dados do `.exe`;
- mantém na tela "Sobre" o aviso do RustDesk e o link para este código, como a AGPL exige.

Os ícones ficam em `remote-speed/marca/`.

Os gatilhos automáticos do projeto original (builds noturnos, CI em cada push) foram desligados neste fork.
