import {checkBot,pollTelegram} from '../services/telegram';

test('Telegram diagnostica configuração sem imprimir credenciais ou URL',async()=>{
  const saved=process.env.TELEGRAM_BOT_TOKEN;
  const warn=jest.spyOn(console,'warn').mockImplementation(()=>{});
  const info=jest.spyOn(console,'info').mockImplementation(()=>{});
  const mock=jest.spyOn(global,'fetch').mockRejectedValue(Error('secret-example'));
  try{
    delete process.env.TELEGRAM_BOT_TOKEN;
    await pollTelegram();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ausente'));
    expect(mock).not.toHaveBeenCalled();
    process.env.TELEGRAM_BOT_TOKEN=' secret-example ';
    mock.mockResolvedValueOnce(Response.json({ok:true,result:{username:'TestBot'}}))
      .mockResolvedValueOnce(Response.json({ok:true,result:{url:'https://private.invalid'}}))
      .mockResolvedValueOnce(Response.json({ok:false,description:'secret-example'},{status:401}));
    await checkBot();
    expect(mock.mock.calls[0][0]).toBe('https://api.telegram.org/botsecret-example/getMe');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Webhook ativo'));
    await checkBot();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('401'));
    await checkBot();
    expect(JSON.stringify([info.mock.calls,warn.mock.calls])).not.toMatch(/secret-example|private.invalid/);
  }finally{
    if(saved===undefined)delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN=saved;
    mock.mockRestore();warn.mockRestore();info.mockRestore();
  }
});
