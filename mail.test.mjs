import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
const transport=nodemailer.createTransport({streamTransport:true,buffer:true,disableFileAccess:true,disableUrlAccess:true});
try {
  const result=await transport.sendMail({from:'test@example.test',to:'recipient@example.test',subject:'Vault test',text:'A synthetic test message. No email is sent.'});
  const message=String(result.message);
  assert.match(message,/Subject: Vault test/);
  assert.match(message,/A synthetic test message/);
  console.log('Nodemailer offline MIME generation passed');
} finally { transport.close(); }

import { validateContact, ContactAdmission } from './src/utils/contactGuard.ts';
const validContact={name:'Test User',email:'test@example.com',message:'Hello'};
assert.deepEqual(validateContact(validContact),validContact);
for(const invalid of [{...validContact,name:42},{...validContact,email:['test@example.com']},{...validContact,email:'a@example.com,b@example.com'},{...validContact,email:'a@example.com\r\nBcc: b@example.com'},{...validContact,name:'Test\nSubject: injected'},{...validContact,message:'x'.repeat(5001)}])assert.equal(validateContact(invalid),null);
const contactGate=new ContactAdmission();
const first=contactGate.acquire('peer',0),second=contactGate.acquire('peer',0);
assert.ok(first&&second);assert.equal(contactGate.acquire('other',0),null);
first();first();second();
for(let i=0;i<3;i++){const release=contactGate.acquire('peer',0);assert.ok(release);release();}
assert.equal(contactGate.acquire('peer',0),null);
assert.ok(contactGate.acquire('peer',3600000));
console.log('Contact validation and admission assertions passed');
