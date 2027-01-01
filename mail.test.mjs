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
