async function check() {
  if (!process.env.GEMINI_API_KEY) return;
  const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
  url.searchParams.set('pageSize','1000');
  const response = await fetch(url, {
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error();
  const { models } = await response.json();
  for (const {name, supportedGenerationMethods} of models) {
    if (/^models\/gemini-[a-z0-9.-]+image[a-z0-9.-]*$/.test(name) && supportedGenerationMethods.includes('generateContent')) console.log('Image model:', name);
  }
}
check().catch(()=>console.warn('Image model catalog unavailable'));
