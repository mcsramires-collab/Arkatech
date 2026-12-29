import {randomUUID} from 'node:crypto';
import {Blocked,Failure} from './config.mjs';
export const MAX_PNG=3*1024*1024;
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
export const browserErrors={
  sandbox: [Blocked,'Chromium indisponível no serviço de navegador; verifique sandbox e logs'],
  config: [Blocked,'Configuração ou origem do navegador incompatível'],
  navigation: [Failure,'Falha de navegação ou formulário no portal'],
  activation_page: [Failure,'Ativação: página do convite não abriu corretamente'],
  activation_identity: [Failure,'Ativação: empresa ou destinatário sintético não confirmado no portal'],
  activation_fields: [Failure,'Ativação: campos de nova senha ou confirmação não encontrados/preenchidos'],
  activation_terms: [Failure,'Ativação: aceite do Termo de Uso não localizado ou não confirmado'],
  activation_hydration: [Failure,'Ativação: formulário ainda não ficou interativo'],
  activation_rejected: [Failure,'Ativação: portal apresentou erro ao enviar a ficha'],
  activation_submit: [Failure,'Ativação: envio da ficha não confirmado; confira se a conta foi ativada antes de repetir'],
  activation_login: [Failure,'Ativação: ficha enviada e tela de login aberta, mas login do segurado não confirmado'],
  login: [Failure,'Tela de login não respondeu HTTP 2xx'],
  insurer_import_entry: [Failure,'Wizard: entrada manual do cadastro não localizada (Continuar sem documento)'],
  insurer_import_transition: [Failure,'Wizard: botão manual acionado, mas a tela Identificação do segurado não abriu'],
  insurer_cnpj_missing: [Failure,'Wizard: campo principal CNPJ/CPF ausente, duplicado ou não editável na etapa Identificação'],
  insurer_cnpj_value: [Failure,'Wizard: o campo principal não reteve o CNPJ sintético após máscara e renderização'],
  insurer_cnpj_blocked: [Failure,'Wizard: o CNPJ foi preenchido, mas a validação do portal manteve Continuar bloqueado'],
  insurer_cnpj_input: [Failure,'Wizard: campo CNPJ do segurado não localizado ou não reteve o valor informado'],
  insurer_cnpj_next: [Failure,'Wizard: CNPJ preenchido, mas a etapa Dados da empresa não abriu'],
  insurer_identification: [Failure,'Wizard: identificação do segurado não concluída'],
  insurer_company: [Failure,'Wizard: dados da empresa não concluídos'],
  insurer_contact: [Failure,'Wizard: contato de treinamento não concluído'],
  insurer_policy: [Failure,'Wizard: dados da apólice não concluídos'],
  insurer_broker: [Failure,'Wizard: corretora líder não localizada ou não selecionada'],
  insurer_confirm: [Failure,'Wizard: revisão e confirmação da ficha não concluídas'],
  insurer_create_result: [Failure,'Wizard: resultado da criação não confirmado na interface; confira a API antes de repetir'],
  portal_target: [Blocked,'Portal não confirmou o cadastro sintético da API atestada; nenhuma alteração visual autorizada'],
  evidence: [Failure,'Captura de evidência inválida ou muito grande']
};
export class BrowserTaskError extends Error {
  constructor(code){super(code);this.code=code;}
}
export function pngValid(bytes){return Buffer.isBuffer(bytes)&&bytes.length>signature.length&&bytes.length<=MAX_PNG&&bytes.subarray(0,8).equals(signature);}
export function resultError(code,png){const [Type,message]=browserErrors[code]||browserErrors.navigation;const failure=new Type(message);if(pngValid(png))failure.png=png;return failure;}
export class BrowserBridge {
  constructor(timeout=150000){this.timeout=timeout;this.current=null;}
  submit(payload){
    if(this.current)throw new Blocked('Navegador ocupado');
    return new Promise((resolve,reject)=>{
      const timeout=payload.kind==='insurer-create'&&this.timeout===150000?240000:this.timeout;
      const id=randomUUID(),deadline=Date.now()+timeout;
      const task={...payload,id,deadline};
      const timer=setTimeout(()=>{
        const claimed=this.current?.claimed;
        this.current=null;
        reject(claimed?new Failure('Navegador não confirmou o resultado; confira o cadastro antes de repetir'):new Blocked('Serviço de navegador não recebeu a tarefa; verifique conexão e token'));
      },timeout);
      this.current={task,id,deadline,claimed:false,timer,resolve,reject};
    });
  }
  claim(){
    const current=this.current;
    if(!current||current.claimed||current.task.deadline<=Date.now())return null;
    current.claimed=true;
    const task=current.task;current.task=null;
    return task;
  }
  complete(b){
    const current=this.current;
    if(!current?.claimed||current.id!==b?.id||current.deadline<=Date.now())return false;
    if(b.status!=='ok'&&!(b.status==='error'&&Object.hasOwn(browserErrors,b.code)))return false;
    let bytes;
    if(b.status==='ok'||b.png!==undefined){
      if(typeof b.png!=='string'||b.png.length>Math.ceil(MAX_PNG/3)*4)return false;
      bytes=Buffer.from(b.png,'base64');
      if(!pngValid(bytes))return false;
    }
    clearTimeout(current.timer);this.current=null;
    if(b.status==='ok')current.resolve(bytes);else current.reject(resultError(b.code,bytes));
    return true;
  }
}
export const bridge=new BrowserBridge();


