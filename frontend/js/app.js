import { CONFIG } from './config.js?v=rest-default-1';
import { createAudioManager } from './audio-manager.js?v=movil-directo-1';
import { bindVoiceControls, renderControlState } from './ui.js?v=giros-combinados-1';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG);
