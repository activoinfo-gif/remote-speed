# Licenciamento do Remote Speed — especificação

Combinado com o Ricardo em 09/12/2026.

## Regras do produto

**Licença paga (por máquina que acessa):**

| Plano | Preço por máquina, por mês | 3 máquinas | 5 máquinas | 10 máquinas |
|---|---|---|---|---|
| 3 meses | R$ 50,00 | R$ 450,00 | R$ 750,00 | R$ 1.500,00 |
| 6 meses | R$ 40,00 | R$ 720,00 | R$ 1.200,00 | R$ 2.400,00 |
| 12 meses | R$ 30,00 | R$ 1.080,00 | R$ 1.800,00 | R$ 3.600,00 |

- "Máquina" é **qualquer computador com o Remote Speed**: tanto o do técnico, que acessa, quanto o do cliente, que é acessado. Cada um ocupa uma vaga.
- O computador acessado pode ter **licença própria** ou receber uma **vaga cedida** pelo dono de uma licença, no painel dele, entre as vagas disponíveis.
- Só há acesso sem limite quando **os dois lados** estão licenciados.
- A chave fica presa ao primeiro dono (o e-mail da chave) e ativa o **painel admin** dele. Lá dentro aparece a quantidade exata de vagas do plano para atribuir aos computadores.
- Uma vaga só pode ser **liberada 30 dias depois** de atribuída (evita revezar a licença entre muitas máquinas).
- Pix com o mesmo desconto do Tech Assist (10%); cartão no preço cheio.
- Cada licença paga tem **painel próprio** para administrar as máquinas e os computadores atendidos.

**Uso grátis (sem chave):**

- Sem painel de administração.
- Cada sessão dura no máximo **10 minutos**.
- **Técnico sem licença**, ou seja, o computador que acessa:
  - depois da 1ª sessão, espera de **20 minutos**; depois da 2ª, **40**; depois da 3ª, **80**. A espera dobra a cada sessão;
  - o ciclo **zera 24 horas** depois da primeira sessão.
- **Computador acessado sem licença**, mesmo que o técnico seja pago: 10 minutos de uso e **20 minutos de espera, sempre** (sem dobrar).
- Se os dois lados forem grátis, vale a regra mais restrita (a espera que dobra).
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
   - `ceder`: o dono, pelo painel, coloca um computador de cliente (pelo ID) em uma das vagas livres.
   - `sessao/iniciar` e `sessao/encerrar`: recebem o ID dos dois lados, conferem as licenças e devolvem o tempo permitido.
     O limite e a espera são registrados por ID de cada lado (dobrando para o técnico grátis, fixa de 20 min para o acessado grátis).
     O lado acessado também confere com o servidor, para que um programa alterado no lado do técnico não fure o limite.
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
