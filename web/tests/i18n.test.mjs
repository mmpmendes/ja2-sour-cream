import test from 'node:test';
import assert from 'node:assert/strict';
import {selectLanguage,translate} from '../launcher/i18n.mjs';

test('Portuguese browser preferences and explicit selection, English fallback',()=>{
    assert.equal(selectLanguage(null,null,['pt-PT','en']),'pt-PT');
    assert.equal(selectLanguage(null,null,['pt-BR']),'pt-PT');
    assert.equal(selectLanguage(null,null,['de','en','pt']),'en');
    assert.equal(selectLanguage(null,null,['de']),'en');
    assert.equal(selectLanguage(null,'en',['pt-PT']),'en');
    assert.equal(selectLanguage('pt-PT','en',['en']),'pt-PT');
});
test('runtime messages, errors and numbers translate without altering placeholders or data',()=>{
    assert.equal(translate('Saves are synchronized with the server.','pt-PT'),'Gravações sincronizadas com o servidor.');
    assert.equal(translate('Saves kept locally. Sign in to the private server and retry.','pt-PT'),
        'Gravações guardadas localmente. Autentica-te no servidor privado e tenta novamente.');
    assert.equal(translate('Imported 1 save(s) into this browser. Use Load Game after Play.','pt-PT'),
        'Importada 1 gravação para este navegador. Escolhe carregar jogo depois de Jogar.');
    assert.equal(translate('50% · 10.1 of 20.2 MB · 2/4 files · 1.0 MB cached · 9.1 MB downloaded','pt-PT'),
        '50% · 10,1 de 20,2 MB · 2/4 ficheiros · 1,0 MB em cache · 9,1 MB transferidos');
    assert.equal(translate('Test campaign.sav','pt-PT'),'Test campaign.sav');
    assert.equal(translate('The engine stopped. Reload this page to try again.','en'),
        'The engine stopped. Reload this page to try again.');
});

test('codename is display-only and translated',()=>{
    assert.equal(translate('CODENAME: SOUR CREAM','pt-PT'),'NOME DE CÓDIGO: SOUR CREAM');
    assert.equal(translate('CODENAME: SOUR CREAM','en'),'CODENAME: SOUR CREAM');
    assert.equal(translate('JAGGED ALLIANCE 2','pt-PT'),'JAGGED ALLIANCE 2');
});

test('security audit labels localize without changing opaque identifiers',()=>{
    assert.equal(translate('Security audit','pt-PT'),'Auditoria de segurança');
    assert.equal(translate('credentials-refused','pt-PT'),'Credenciais recusadas');
    assert.equal(translate('login','pt-PT'),'Início de sessão');
    assert.equal(translate('be3cf765a3aa96d3c1157af478dc09af','pt-PT'),'be3cf765a3aa96d3c1157af478dc09af');
});
