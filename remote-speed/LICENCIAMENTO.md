# Licenciamento do Remote Speed — especificação

Combinado com o Ricardo em 09/12/2026.

## Regras do produto

**Licença paga (por máquina que acessa):**

| Plano | Preço por máquina, por mês | 3 máquinas | 5 máquinas | 10 máquinas |
|---|---|---|---|---|
| 3 meses | R$ 50,00 | R$ 450,00 | R$ 750,00 | R$ 1.500,00 |
| 6 meses | R$ 40,00 | R$ 720,00 | R$ 1.200,00 | R$ 2.400,00 |
| 12 meses | R$ 30,00 | R$ 1.080,00 | R$ 1.800,00 | R$ 3.600,00 |

- "Máquina" é o computador do técnico que **acessa**. O computador do cliente final, que só recebe o acesso, não precisa de licença.
- Pix com o mesmo desconto do Tech Assist (10%); cartão no preço cheio.
- Cada licença paga tem **painel próprio** para administrar as máquinas e os computadores atendidos.

**Uso grátis (sem chave):**

- Sem painel de administração.
- Cada sessão de acesso dura no máximo **10 minutos**.
- Depois da 1ª sessão: espera de **20 minutos**. Depois da 2ª: **40**. Depois da 3ª: **80**. A espera dobra a cada sessão.
- O ciclo **zera 24 horas** depois da primeira sessão do ciclo.
- O controle fica no servidor, não no computador, para não ser burlado apagando arquivos.

**Venda:** junto com o Tech Assist (rn.rninfocell.com.br), adicionando o produto Remote Speed à página existente, com links entre as páginas.

## Arquitetura

1. **Chave de ativação `RS1`**: mesmo formato e mesma assinatura Ed25519 do Tech Assist:
   `RS1|email|maquinas|validade AAAA-MM-DD|emitida`.
   O prefixo `RS1` impede que uma chave do Tech Assist (`RN1`) ative o Remote Speed, e vice-versa.
   O gerador de chaves e a emissão automática do Tech Assist ganham a opção do produto.

2. **Serviço de licenças** no servidor do Remote Speed (container próprio, publicado pelo Caddy em `/licenca/`):
   - `ativar`: confere a chave com a chave pública e conta as máquinas já ativadas.
     Se couber, registra a máquina e devolve um comprovante assinado pelo servidor, que vale 7 dias e é renovado sozinho.
   - `liberar` e `desativar`: o dono libera uma vaga para trocar de computador.
   - `gratis/iniciar` e `gratis/encerrar`: controlam os 10 minutos e a espera crescente por ID da máquina.
   - Na primeira ativação, cria a conta do dono no painel, com acesso só aos computadores dele.

3. **Programa (fork)**:
   - tela "Licença" nas configurações, com e-mail e chave;
   - antes de conectar em outro computador: se o comprovante for válido, conecta; senão, pede a vez grátis ao servidor;
   - no uso grátis, um contador na janela encerra a sessão aos 10 minutos e mostra o link de compra.

4. **Venda (Tech Assist `vendas.js`)**: produto Remote Speed com plano (3, 6 ou 12 meses) × quantidade de máquinas (3, 5 ou 10). Depois do pagamento aprovado, emite a chave RS1 e manda por e-mail, como já é feito hoje.

## Ordem de entrega

1. Serviço de licenças no servidor + chave RS1 no gerador.
2. Tela de licença e limite grátis no programa.
3. Painel próprio por licença.
4. Produto Remote Speed na página de vendas do Tech Assist.
