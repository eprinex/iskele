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
