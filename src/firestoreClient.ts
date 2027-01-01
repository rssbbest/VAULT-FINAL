// Load only for a confirmed account, not on the public landing page.
export {db} from './firebase';
export {collection,doc,setDoc,deleteDoc,onSnapshot} from 'firebase/firestore';
