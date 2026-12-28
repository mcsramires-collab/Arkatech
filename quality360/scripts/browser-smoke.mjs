// CI only: browser hits its own local synthetic dashboard, never a configured target.
import { chromium } from 'playwright';
const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage({viewport:{width:1280,height:860}});
  await page.goto('http://127.0.0.1:3000/');
  await page.locator('#token').fill(process.env.QUALITY_DASHBOARD_TOKEN);
  await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await page.getByRole('heading',{name:'Jornadas de homologação'}).waitFor();
  await page.locator('#prompt').fill('testar Telegram e LMI');
  await page.getByRole('button',{name:'Montar plano'}).click();
  await page.getByRole('button',{name:'Executar 2 selecionados'}).waitFor();
  await page.getByRole('button',{name:'Smoke',exact:true}).click();
  await page.getByRole('button',{name:'Executar 2 selecionados'}).click();
  await page.locator('#results').getByText('BLOCKED',{exact:true}).first().waitFor({timeout:20000});
  console.log('UI smoke: autenticação, plano, seleção e bloqueio sem alvo confirmados.');
}finally{await browser.close();}
