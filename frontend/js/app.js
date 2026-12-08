import { CONFIG } from './config.js';
import { createAudioManager } from './audio-manager.js?v=escucha-1';
import { bindVoiceControls, renderControlState } from './ui.js?v=escucha-1';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG);
