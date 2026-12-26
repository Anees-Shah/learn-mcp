// Marks one person's email as confirmed, so they can accept invitations. The server sends no
// email, so whoever runs it does this by hand, after checking that the address is really theirs.
//
// Run with: npm run person:confirm -- sara@example.com
import { d1, emailArgument } from "./d1.ts";

const email = emailArgument();
const [person] = d1<{ name: string }>(`UPDATE "user" SET "emailVerified" = 1 WHERE email = '${email}' RETURNING name`);
console.log(person ? `Confirmed ${email} (${person.name}).` : `Nobody has signed up as ${email}.`);
