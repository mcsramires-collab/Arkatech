import { calendar, brDay, formatCnpj, messageHtml, today, shiftDay } from './telegramPresentation';
test('calendário inclui dia atual, respeita futuro e preserva CNPJ alfanumérico',()=>{
  const now=today(),rows=calendar(now.slice(0,7));
  expect(rows.flat().some(([label,action])=>label==='Hoje'&&action==='ui:day:'+now)).toBe(true);
  expect(rows.flat().some(([,action])=>action==='ui:day:'+shiftDay(now,1))).toBe(false);
  expect(brDay('2026-12-28')).toBe('28/12/2026');
  expect(formatCnpj('12ABC345000199')).toBe('12.ABC.345/0001-99');
});
test('formatação segura para dados provenientes de cadastro, protocolo e mensagens',()=>{
  expect(messageHtml('Empresa: <b>&X</b>\nProtocolo: A&B')).toBe('<b>Empresa:</b> &lt;b&gt;&amp;X&lt;/b&gt;\n<b>Protocolo:</b> <code>A&amp;B</code>');
});
