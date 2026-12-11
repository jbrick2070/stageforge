import { createRoot } from 'react-dom/client';
import { registerStageForgePwa } from './pwa/register';
import { XrShowApp } from './xr/XrShowApp';
import './xr/xrShow.css';

createRoot(document.getElementById('root')!).render(<XrShowApp />);
void registerStageForgePwa();
