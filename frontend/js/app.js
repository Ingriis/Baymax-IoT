import { CONFIG } from './config.js?v=rest-default-1';
import { createAudioManager } from './audio-manager.js?v=escucha-1';
import { bindVoiceControls, renderControlState } from './ui.js?v=rest-default-1';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG);
