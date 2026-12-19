let session = { apiKey: '', model: 'gpt-6.2-sol' };

export function aiStatus() {
  return { configured: Boolean(session.apiKey), model: session.model, persistence: 'session' };
}

export function configureAi(apiKey, model = 'gpt-6.2-sol') {
  const key = String(apiKey || '').trim();
  const selectedModel = String(model || '').trim();
  if (!key) {
    session = { apiKey: '', model: selectedModel || 'gpt-6.2-sol' };
    return aiStatus();
  }
  if (key.length < 20 || key.length > 500 || /\s/.test(key)) throw new Error('API anahtarının biçimi geçerli görünmüyor.');
  if (!/^[a-zA-Z0-9._-]{2,100}$/.test(selectedModel)) throw new Error('Model adında desteklenmeyen karakter var.');
  session = { apiKey: key, model: selectedModel };
  return aiStatus();
}

export async function askAi({ messages, projectName, projectPath, filePath, fileContent }) {
  if (!session.apiKey) throw new Error('Önce AI ayarlarına API anahtarını gir.');
  const cleanMessages = (Array.isArray(messages) ? messages : [])
    .slice(-10)
    .filter((item) => ['user', 'assistant'].includes(item?.role) && typeof item?.content === 'string')
    .map((item) => ({ role: item.role, content: item.content.slice(0, 8000) }));
  if (!cleanMessages.length || cleanMessages[cleanMessages.length - 1].role !== 'user') throw new Error('Bir mesaj yazıp tekrar dene.');
  const context = [
    `İskele içindeki proje: ${String(projectName || 'seçilmedi').slice(0, 120)}`,
    `Proje yolu: ${String(projectPath || '').slice(0, 500)}`,
    filePath ? `Açık dosya: ${String(filePath).slice(0, 500)}` : 'Açık dosya yok.',
    fileContent ? `\nDosya içeriği (okuma bağlamı):\n\`\`\`\n${String(fileContent).slice(0, 30000)}\n\`\`\`` : '',
  ].filter(Boolean).join('\n');
  const input = [
    { role: 'user', content: `Proje bağlamı:\n${context}` },
    ...cleanMessages,
  ];
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.apiKey}` },
    body: JSON.stringify({
      model: session.model,
      instructions: 'Sen İskele içinde çalışan Türkçe yazılım mühendisisin. Kullanıcı projeyi geliştirmek, kodlamak ve doğrulamak için yardım alır. İsteği küçük, uygulanabilir adımlara ayır; açık dosya içeriği verildiğinde ve değişiklik istendiğinde mümkünse açık dosyanın eksiksiz yeni metnini tek fenced code block olarak üret. Bunun üstünde değişenleri kısa özetle, ardından ilgili test veya kontrol komutunu ve beklenen sonucu belirt. Kodun geri kalanını görmeden tam dosya üretemeyeceksen önce gerekli dosyayı iste. Dosyayı kaydettiğini veya test çalıştırdığını iddia etme: kullanıcı taslağı onaylayıp uygular, sonra terminalde kontrolü başlatır. Komutları açıklayıp yıkıcı veya dış sisteme yazan komutlardan kaçın. Emin olmadığın noktayı belirt.',
      input,
      store: false,
    }),
    signal: AbortSignal.timeout(120000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || `OpenAI isteği başarısız oldu (${response.status}).`);
  const text = (payload.output || []).flatMap((item) => item.content || [])
    .filter((item) => item.type === 'output_text')
    .map((item) => item.text || '')
    .join('\n')
    .trim();
  if (!text) throw new Error('AI yanıt verdi ancak metin içeriği boştu.');
  return { text, model: session.model };
}

const AGENT_TOOLS = [
  { type: 'function', name: 'list_project_files', description: 'List the project files. Returns paths relative to the project root.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'Optional relative directory; empty means project root.' } }, required: ['path'], additionalProperties: false } },
  { type: 'function', name: 'search_project', description: 'Search project text files for a phrase or regular expression.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } },
  { type: 'function', name: 'read_project_file', description: 'Read a text file inside the selected project.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false } },
  { type: 'function', name: 'write_project_file', description: 'Create or replace a text file inside the selected project.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false } },
  { type: 'function', name: 'create_project_directory', description: 'Create a directory inside the selected project.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false } },
  { type: 'function', name: 'delete_project_file', description: 'Delete one file inside the selected project when the user explicitly requested it.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false } },
  { type: 'function', name: 'get_project_diff', description: 'Read the current Git status and diff summary for the selected project.', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } },
  { type: 'function', name: 'run_project_check', description: 'Run a project-defined test, build, lint, or typecheck script and return its real output.', parameters: { type: 'object', properties: { check: { type: 'string', enum: ['test', 'build', 'lint', 'typecheck'] } }, required: ['check'], additionalProperties: false } },
  { type: 'function', name: 'inspect_project', description: 'Inspect project structure and report known setup checks.', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } },
];

export async function runAiAgent({ messages, projectName, projectPath, tools }) {
  if (!session.apiKey) throw new Error('Önce AI ayarlarına API anahtarını gir.');
  const cleanMessages = (Array.isArray(messages) ? messages : [])
    .slice(-12).filter((item) => ['user', 'assistant'].includes(item?.role) && typeof item?.content === 'string')
    .map((item) => ({ role: item.role, content: item.content.slice(0, 8000) }));
  if (!cleanMessages.length || cleanMessages.at(-1).role !== 'user') throw new Error('Bir mesaj yazıp tekrar dene.');
  if (!projectPath) throw new Error('Kod ajanı için önce bir proje seç.');
  const input = [
    { role: 'user', content: `Seçili proje: ${String(projectName || '').slice(0, 120)}\nProje kökü: ${String(projectPath).slice(0, 500)}\nAraçları kullanarak işi tamamla: önce kodu incele, değişiklikleri dosyalara yaz, uygun kontrolleri çalıştır, başarısızsa hataları gider ve yeniden dene. Gerçekleştirmediğin bir işi yapmış gibi söyleme. Komut çalıştırırken yalnızca test/build/lint/typecheck araçlarını kullan.\nİstek:` },
    ...cleanMessages,
  ];
  const steps = [];
  let calls = 0;
  for (let turn = 0; turn < 12; turn += 1) {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.apiKey}` },
      body: JSON.stringify({
        model: session.model,
        instructions: 'Sen İskele içinde çalışan otonom yazılım ajanısın. İskele araçlarını kullanarak seçili projeyi incele, birden fazla dosyayı düzenle, uygun testleri çalıştır ve hataları düzelt. Dosya yazma işlemleri proje içinde kalır. Önce ilgili dosyaları oku; küçük ve tutarlı değişiklikler yap. Test başarısızsa gerçek çıktıyı değerlendir, düzelt ve tekrar dene. İş tamamlanınca hangi dosyaları değiştirdiğini ve hangi kontrollerin sonucunu özetle. İnternete veya uzak depoya veri gönderme, commit/push yapma, sırları okuma. Kullanıcı açıkça istemedikçe install/deploy işlemi yapma.',
        input,
        tools: AGENT_TOOLS,
        tool_choice: 'auto',
        store: false,
      }),
      signal: AbortSignal.timeout(240000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error?.message || `OpenAI isteği başarısız oldu (${response.status}).`);
    const output = Array.isArray(payload.output) ? payload.output : [];
    const functionCalls = output.filter((item) => item.type === 'function_call');
    if (!functionCalls.length) {
      const text = output.flatMap((item) => item.content || []).filter((item) => item.type === 'output_text').map((item) => item.text || '').join('\n').trim();
      if (!text) throw new Error('AI yanıt verdi ancak metin içeriği boştu.');
      return { text, steps, model: session.model };
    }
    input.push(...output);
    for (const call of functionCalls) {
      calls += 1;
      if (calls > 30) throw new Error('Ajan araç sınırına ulaştı; isteği daha küçük adımlara böl.');
      let result;
      const toolName = call.name;
      try {
        const args = JSON.parse(call.arguments || '{}');
        const execute = tools[toolName];
        if (!execute) throw new Error('Bu araç İskele’de kullanılamıyor.');
        steps.push({ tool: toolName, status: 'running', detail: args.path || args.check || '' });
        result = await execute(args);
        steps[steps.length - 1] = { tool: toolName, status: result?.exitCode !== undefined && result.exitCode !== 0 ? 'error' : 'done', detail: args.path || args.check || '', result: String(typeof result === 'string' ? result : JSON.stringify(result)).slice(0, 12000) };
      } catch (error) {
        if (steps.at(-1)?.tool === toolName && steps.at(-1)?.status === 'running') steps[steps.length - 1] = { tool: toolName, status: 'error', detail: error.message };
        else steps.push({ tool: toolName, status: 'error', detail: error.message });
        result = { error: error.message };
      }
      const toolOutput = typeof result === 'string' ? result : JSON.stringify(result);
      input.push({ type: 'function_call_output', call_id: call.call_id, output: toolOutput.slice(0, 60000) });
    }
  }
  throw new Error('Ajan 12 çalışma turunu tamamladı ancak sonuca ulaşamadı. Son mesajla daha küçük bir adım iste.');
}
