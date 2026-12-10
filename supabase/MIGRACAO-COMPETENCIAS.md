# Competências mensais e migração

O Dashboard registra valores mensais agregados. A competência é representada como `Mar/2026` no snapshot e como `2026-03-01` no PostgreSQL. Uma alteração em janeiro de 2027 pode atingir março de 2026. A data da edição fica separada na auditoria. Períodos antigos continuam editáveis pelas permissões existentes.

## Operação do dashboard

- A seleção de ano mantém os rascunhos dos outros anos. O filtro do painel define os meses de cards, gráficos, grade, CSV, JSON e chat. Relatórios e One Page permitem escolher suas próprias competências.
- O CSV aceita competência com ano no cabeçalho ou coluna `Ano` por linha. Arquivos com meses sem ano pedem o ano de referência. Uma célula presente e vazia remove o valor após a revisão. Zero é lançamento. Células e indicadores omitidos em importações parciais são preservados. Arquivos repetidos com os mesmos valores ficam sem alterações.
- O JSON versão 2 inclui IDs e as competências de cada posição. Uma lista JSON legada pede o calendário da origem. A opção de restaurar o visual preserva indicadores e lançamentos.
- Nome, unidade, meta e direção são globais ao indicador, inclusive no histórico. Antes de cadastrar uma meta diferente para 2027, Segurança Viária precisa decidir se a meta deve ser aplicada a todo o histórico ou se o cadastro precisa ganhar vigência por competência. O mesmo vale para mudança de unidade ou direção.
- A comparação mensal usa o mês de calendário imediatamente anterior, inclusive dezembro para janeiro. Quando a base anterior está ausente, a variação fica indisponível. Os modos de três e seis registros válidos continuam contando observações. Alertas exibem o recorte do painel e podem voltar a ficar pendentes de leitura quando uma correção muda a análise.
- O calendário da interface usa `America/Sao_Paulo`. O checkout não contém jobs. Em ambiente publicado, conferir `cron.job`, se habilitado, e agendamentos da hospedagem. Caso existam, confirmar o fuso e a regra de competência de janeiro para cada job.

## Conferência antes do corte

O acesso de leitura ao projeto publicado seguiu indisponível. O SQL foi ensaiado em PostgreSQL local com PGlite. A aplicação da migração no ambiente publicado e o deploy ficam fora desta entrega.

1. Em leitura autorizada, valide que `public.dashboard_state` tem a linha `id=1`, `data jsonb`, `updated_at timestamptz` e chave única em `id`. Confira as políticas de `SELECT`/`UPDATE` e os gatilhos já instalados. Valide `public.audit_logs.user_email`, `acao` e `detalhes`, o preenchimento automático de `created_at` e quaisquer constraints ou gatilhos de auditoria. Os editores existentes devem gravar com identidades Supabase, para que `auth.uid()` e o e-mail estejam disponíveis. Identifique também gravações via jobs ou conta de serviço.
2. Guarde uma cópia autorizada do snapshot e sua versão, das configurações e dos logs relevantes. Para cada posição de `mesesLabels`, registre o rótulo original e a competência aprovada. Use datas explícitas no próprio rótulo, planilhas de origem, exportações com recorte conhecido ou confirmação documentada do setor. `updated_at`, `ultimaAtualizacao` e `created_at` são informações de edição e sincronização. Quando o calendário estiver ausente, informe também os rótulos de origem comprovados. Rótulos ambíguos ficam pendentes de revisão.
3. A migração SQL prepara tabelas e funções privadas. A chamada administrativa a `dashboard_periods.canonicalize_snapshot(data, competencias_aprovadas, rotulos_de_origem)` permite conferir a transformação antes do corte. Compare cada combinação de indicador e competência com a fonte. Reconcilie separadamente quantidade de valores, zeros e ausências. Para medidas aditivas, confira também os totais. A migração preserva a data mensal de edição como desconhecida quando ela não estiver comprovada.
4. Após a validação, em homologação, chame `dashboard_periods.activate(versao_exata, competencias_aprovadas, evidencia, rotulos_de_origem)`. O último argumento é opcional quando o snapshot já traz os rótulos. A função bloqueia a linha durante o corte, confere a versão, arquiva a origem e o mapeamento, preenche `monthly_values`, reconcilia e ativa a sincronização. A operação inteira pode ser revertida pela transação se a conferência falhar. Para verificar o resultado, execute `dashboard_periods.reconcile(data)` sobre a linha publicada de teste. O resultado deve ter zero divergências.
5. Com o gatilho ativo, o `PATCH` atual mantém o snapshot compatível e sincroniza os valores mensais com chave `(indicador_id, competencia)`. Uma remoção elimina o valor mensal, preservando o antes e o depois no log. Uma edição idêntica não cria log mensal. As políticas de `dashboard_state` continuam autorizando o `PATCH` e o filtro de versão evita gravação sobre uma base desatualizada. O log estruturado e a entrada de compatibilidade em `audit_logs` são gravados na mesma transação. Antes da ativação, a prévia e a proteção da importação já funcionam no snapshot, e a auditoria transacional ainda não está disponível.

## Reversão

Execute `dashboard_periods.reverse_cutover(versao_exata)` em homologação para ensaiar a saída. A função compara o snapshot atual com a tabela mensal, arquiva o estado mais recente e desativa o gatilho. A linha operacional já contém as competências explícitas e todos os lançamentos confirmados, inclusive os que entraram após a troca. O histórico mensal e a auditoria continuam disponíveis para conferência. Mantenha o frontend com competências explícitas durante a reversão. Antes de uma nova ativação, reconcilie qualquer edição confirmada no intervalo com `dashboard_periods.reconcile(data)`.

## Testes locais

```powershell
deno run --allow-read tests/multi-year.test.mjs
deno run --allow-read tests/multi-year-database.test.mjs
npx playwright@1.58.2 install chromium --only-shell
deno run -A tests/multi-year-browser.mjs
```

Use `DGRANEL_BROWSER_EXE` para apontar para um Chrome Headless Shell já instalado. O teste de navegador serve o checkout em loopback, usa respostas Supabase e Groq sintéticas e reaproveita Chart.js, Tailwind e Lucide locais em `.validation-tools`. O teste de banco executa a migration em um PostgreSQL local descartável com as tabelas e políticas de teste.
