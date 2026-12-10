# Liga o envio de e-mails do servidor do Remote Speed (recuperacao automatica de acesso).
# Use uma conta Gmail com verificacao em 2 etapas e uma "senha de app" (myaccount.google.com/apppasswords).
$ErrorActionPreference = 'Stop'
$KEY = Join-Path $env:USERPROFILE 'Downloads\remote-speed.pem'
$SRV = 'ubuntu@13.185.215.54'
Write-Host ''
Write-Host 'E-mail que vai ENVIAR as mensagens de recuperacao (Gmail):' -ForegroundColor Cyan
$u = (Read-Host 'Gmail').Trim()
$s = Read-Host 'Senha de app do Google (16 letras; nao aparece ao digitar)' -AsSecureString
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
try { $p = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)) -replace '\s','' } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
$j = @{ host = 'smtp.gmail.com'; porta = 465; seguranca = 'ssl'; usuario = $u; senha = $p; de = $u; nomeDe = 'Remote Speed' } | ConvertTo-Json -Compress
$p = $null
Write-Host 'Gravando no servidor...'
$j | & ssh -i $KEY $SRV "umask 077; sudo tee /opt/remote-speed/licencas/dados/smtp.json >/dev/null && sudo chown 1000:1000 /opt/remote-speed/licencas/dados/smtp.json && sudo chmod 600 /opt/remote-speed/licencas/dados/smtp.json && echo SALVO"
$j = $null
Write-Host 'Mandando um e-mail de teste para o mesmo endereco...'
& ssh -i $KEY $SRV "sudo docker exec licencas-remote-speed node /app/admin.js testar-email '$u'"
Write-Host ''
Write-Host 'Se apareceu EMAIL_OK, confira a caixa de entrada (ou o spam) desse Gmail.' -ForegroundColor Green
