use std::borrow::Cow;

use crate::{
    Intent, State, controls,
    skin::{Glass, Palette, glass, glyph, palette},
};
use rune::{
    BackdropBlur, Color, Cursor, El, Icon, Key, KeyEvent, Phase, Tx, col, el, icon, row, text_input,
};
use serde_json::Value;

use super::{Menu, dismiss, effort, frontier, open};
use crate::dock::{actionable, bound_press, caption};

const TWO_PANES: f32 = 845.;
const COMPACT: f32 = 500.;
const MINIMAL: f32 = 376.;
const HEADER: f32 = 43.;
const FOOTER: f32 = 52.;
const RADIUS: f32 = 19.;
const ROW: f32 = 33.;

const GROUP: Icon = Icon {
    name: "model-group",
    view: 24.,
    body: r#"<g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="3.5"/><path d="M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1M16 4a3.5 3.5 0 0 1 0 7m2 3a5 5 0 0 1 4 5v1"/></g>"#,
};
const PLOT: Icon = Icon {
    name: "model-frontier",
    view: 24.,
    body: r#"<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18M6 15l5-6 4 3 6-8"/><circle cx="11" cy="9" r="1"/><circle cx="15" cy="12" r="1"/></g>"#,
};

/* Provider SVGs: LobeHub icons-static-svg 1.107.0, retained from dev.
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
pub(crate) fn provider_logo(id: &str) -> Option<&'static Icon> {
    match id {
        "openai-codex" => {
            static LOGO: Icon = Icon {
                name: "provider-openai-codex",
                view: 24.,
                body: r##"<path d="M19.503 0H4.496A4.496 4.496 0 000 4.496v15.007A4.496 4.496 0 004.496 24h15.007A4.496 4.496 0 0024 19.503V4.496A4.496 4.496 0 0019.503 0z" fill="#fff"></path><path d="M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-1.204.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335c-.152-.202-.303-.392-.414-.617a5.81 5.81 0 01-.37-.961 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.212-.141.413-.251.601-.33.215-.089.43-.164.646-.227a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z" fill="url(#lobe-icons-codex-_R_0_)"></path><defs><linearGradient gradientUnits="userSpaceOnUse" id="lobe-icons-codex-_R_0_" x1="12" x2="12" y1="3" y2="21"><stop stop-color="#B1A7FF"></stop><stop offset=".5" stop-color="#7A9DFF"></stop><stop offset="1" stop-color="#3941FF"></stop></linearGradient></defs>"##,
            };
            Some(&LOGO)
        }
        "openai" => {
            static LOGO: Icon = Icon {
                name: "provider-openai",
                view: 24.,
                body: r##"<g fill="currentColor" fill-rule="evenodd"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"></path></g>"##,
            };
            Some(&LOGO)
        }
        "anthropic" => {
            static LOGO: Icon = Icon {
                name: "provider-anthropic",
                view: 24.,
                body: r##"<g fill="currentColor" fill-rule="evenodd"><path d="M13.827 3.52h3.603L24 20h-3.603l-6.57-16.48zm-7.258 0h3.767L16.906 20h-3.674l-1.343-3.461H5.017l-1.344 3.46H0L6.57 3.522zm4.132 9.959L8.453 7.687 6.205 13.48H10.7z"></path></g>"##,
            };
            Some(&LOGO)
        }
        "gemini" => {
            static LOGO: Icon = Icon {
                name: "provider-gemini",
                view: 24.,
                body: r##"<path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="#3186FF"></path><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#lobe-icons-gemini-0-_R_0_)"></path><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#lobe-icons-gemini-1-_R_0_)"></path><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#lobe-icons-gemini-2-_R_0_)"></path><defs><linearGradient gradientUnits="userSpaceOnUse" id="lobe-icons-gemini-0-_R_0_" x1="7" x2="11" y1="15.5" y2="12"><stop stop-color="#08B962"></stop><stop offset="1" stop-color="#08B962" stop-opacity="0"></stop></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="lobe-icons-gemini-1-_R_0_" x1="8" x2="11.5" y1="5.5" y2="11"><stop stop-color="#F94543"></stop><stop offset="1" stop-color="#F94543" stop-opacity="0"></stop></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="lobe-icons-gemini-2-_R_0_" x1="3.5" x2="17.5" y1="13.5" y2="12"><stop stop-color="#FABC12"></stop><stop offset=".46" stop-color="#FABC12" stop-opacity="0"></stop></linearGradient></defs>"##,
            };
            Some(&LOGO)
        }
        "deepseek" => {
            static LOGO: Icon = Icon {
                name: "provider-deepseek",
                view: 24.,
                body: r##"<path d="M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z" fill="#4D6BFE"></path>"##,
            };
            Some(&LOGO)
        }
        "xai" => {
            static LOGO: Icon = Icon {
                name: "provider-xai",
                view: 24.,
                body: r##"<g fill="currentColor" fill-rule="evenodd"><path d="M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z"></path></g>"##,
            };
            Some(&LOGO)
        }
        "minimax" => {
            static LOGO: Icon = Icon {
                name: "provider-minimax",
                view: 24.,
                body: r##"<defs><linearGradient id="lobe-icons-minimax-_R_0_" x1="0%" x2="100.182%" y1="50.057%" y2="50.057%"><stop offset="0%" stop-color="#E2167E"></stop><stop offset="100%" stop-color="#FE603C"></stop></linearGradient></defs><path d="M16.278 2c1.156 0 2.093.927 2.093 2.07v12.501a.74.74 0 00.744.709.74.74 0 00.743-.709V9.099a2.06 2.06 0 012.071-2.049A2.06 2.06 0 0124 9.1v6.561a.649.649 0 01-.652.645.649.649 0 01-.653-.645V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v7.472a2.037 2.037 0 01-2.048 2.026 2.037 2.037 0 01-2.048-2.026v-12.5a.785.785 0 00-.788-.753.785.785 0 00-.789.752l-.001 15.904A2.037 2.037 0 0113.441 22a2.037 2.037 0 01-2.048-2.026V18.04c0-.356.292-.645.652-.645.36 0 .652.289.652.645v1.934c0 .263.142.506.372.638.23.131.514.131.744 0a.734.734 0 00.372-.638V4.07c0-1.143.937-2.07 2.093-2.07zm-5.674 0c1.156 0 2.093.927 2.093 2.07v11.523a.648.648 0 01-.652.645.648.648 0 01-.652-.645V4.07a.785.785 0 00-.789-.78.785.785 0 00-.789.78v14.013a2.06 2.06 0 01-2.07 2.048 2.06 2.06 0 01-2.071-2.048V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v3.8a2.06 2.06 0 01-2.071 2.049A2.06 2.06 0 010 12.9v-1.378c0-.357.292-.646.652-.646.36 0 .653.29.653.646V12.9c0 .418.343.757.766.757s.766-.339.766-.757V9.099a2.06 2.06 0 012.07-2.048 2.06 2.06 0 012.071 2.048v8.984c0 .419.343.758.767.758.423 0 .766-.339.766-.758V4.07c0-1.143.937-2.07 2.093-2.07z" fill="url(#lobe-icons-minimax-_R_0_)" fill-rule="nonzero"></path>"##,
            };
            Some(&LOGO)
        }
        "moonshot" => {
            static LOGO: Icon = Icon {
                name: "provider-moonshot",
                view: 24.,
                body: r##"<g fill="currentColor" fill-rule="evenodd"><path d="M1.052 16.916l9.539 2.552a21.007 21.007 0 00.06 2.033l5.956 1.593a11.997 11.997 0 01-5.586.865l-.18-.016-.044-.004-.084-.009-.094-.01a11.605 11.605 0 01-.157-.02l-.107-.014-.11-.016a11.962 11.962 0 01-.32-.051l-.042-.008-.075-.013-.107-.02-.07-.015-.093-.019-.075-.016-.095-.02-.097-.023-.094-.022-.068-.017-.088-.022-.09-.024-.095-.025-.082-.023-.109-.03-.062-.02-.084-.025-.093-.028-.105-.034-.058-.019-.08-.026-.09-.031-.066-.024a6.293 6.293 0 01-.044-.015l-.068-.025-.101-.037-.057-.022-.08-.03-.087-.035-.088-.035-.079-.032-.095-.04-.063-.028-.063-.027a5.655 5.655 0 01-.041-.018l-.066-.03-.103-.047-.052-.024-.096-.046-.062-.03-.084-.04-.086-.044-.093-.047-.052-.027-.103-.055-.057-.03-.058-.032a6.49 6.49 0 01-.046-.026l-.094-.053-.06-.034-.051-.03-.072-.041-.082-.05-.093-.056-.052-.032-.084-.053-.061-.039-.079-.05-.07-.047-.053-.035a7.785 7.785 0 01-.054-.036l-.044-.03-.044-.03a6.066 6.066 0 01-.04-.028l-.057-.04-.076-.054-.069-.05-.074-.054-.056-.042-.076-.057-.076-.059-.086-.067-.045-.035-.064-.052-.074-.06-.089-.073-.046-.039-.046-.039a7.516 7.516 0 01-.043-.037l-.045-.04-.061-.053-.07-.062-.068-.06-.062-.058-.067-.062-.053-.05-.088-.084a13.28 13.28 0 01-.099-.097l-.029-.028-.041-.042-.069-.07-.05-.051-.05-.053a6.457 6.457 0 01-.168-.179l-.08-.088-.062-.07-.071-.08-.042-.049-.053-.062-.058-.068-.046-.056a7.175 7.175 0 01-.027-.033l-.045-.055-.066-.082-.041-.052-.05-.064-.02-.025a11.99 11.99 0 01-1.44-2.402zm-1.02-5.794l11.353 3.037a20.468 20.468 0 00-.469 2.011l10.817 2.894a12.076 12.076 0 01-1.845 2.005L.657 15.923l-.016-.046-.035-.104a11.965 11.965 0 01-.05-.153l-.007-.023a11.896 11.896 0 01-.207-.741l-.03-.126-.018-.08-.021-.097-.018-.081-.018-.09-.017-.084-.018-.094c-.026-.141-.05-.283-.071-.426l-.017-.118-.011-.083-.013-.102a12.01 12.01 0 01-.019-.161l-.005-.047a12.12 12.12 0 01-.034-2.145zm1.593-5.15l11.948 3.196c-.368.605-.705 1.231-1.01 1.875l11.295 3.022c-.142.82-.368 1.612-.668 2.365l-11.55-3.09L.124 10.26l.015-.1.008-.049.01-.067.015-.087.018-.098c.026-.148.056-.295.088-.442l.028-.124.02-.085.024-.097c.022-.09.045-.18.07-.268l.028-.102.023-.083.03-.1.025-.082.03-.096.026-.082.031-.095a11.896 11.896 0 011.01-2.232zm4.442-4.4L17.352 4.59a20.77 20.77 0 00-1.688 1.721l7.823 2.093c.267.852.442 1.744.513 2.665L2.106 5.213l.045-.065.027-.04.04-.055.046-.065.055-.076.054-.072.064-.086.05-.065.057-.073.055-.07.06-.074.055-.069.065-.077.054-.066.066-.077.053-.06.072-.082.053-.06.067-.074.054-.058.073-.078.058-.06.063-.067.168-.17.1-.098.059-.056.076-.071a12.084 12.084 0 012.272-1.677zM12.017 0h.097l.082.001.069.001.054.002.068.002.046.001.076.003.047.002.06.003.054.002.087.005.105.007.144.011.088.007.044.004.077.008.082.008.047.005.102.012.05.006.108.014.081.01.042.006.065.01.207.032.07.012.065.011.14.026.092.018.11.022.046.01.075.016.041.01L14.7.3l.042.01.065.015.049.012.071.017.096.024.112.03.113.03.113.032.05.015.07.02.078.024.073.023.05.016.05.016.076.025.099.033.102.036.048.017.064.023.093.034.11.041.116.045.1.04.047.02.06.024.041.018.063.026.04.018.057.025.11.048.1.046.074.035.075.036.06.028.092.046.091.045.102.052.053.028.049.026.046.024.06.033.041.022.052.029.088.05.106.06.087.051.057.034.053.032.096.059.088.055.098.062.036.024.064.041.084.056.04.027.062.042.062.043.023.017c.054.037.108.075.161.114l.083.06.065.048.056.043.086.065.082.064.04.03.05.041.086.069.079.065.085.071c.712.6 1.353 1.283 1.909 2.031L7.222.994l.062-.027.065-.028.081-.034.086-.035c.113-.045.227-.09.341-.131l.096-.035.093-.033.084-.03.096-.031c.087-.03.176-.058.264-.085l.091-.027.086-.025.102-.03.085-.023.1-.026L9.04.37l.09-.023.091-.022.095-.022.09-.02.098-.021.091-.02.095-.018.092-.018.1-.018.091-.016.098-.017.092-.014.097-.015.092-.013.102-.013.091-.012.105-.012.09-.01.105-.01c.093-.01.186-.018.28-.024l.106-.008.09-.005.11-.006.093-.004.1-.004.097-.002.099-.002.197-.002z"></path></g>"##,
            };
            Some(&LOGO)
        }
        _ => None,
    }
}

fn dim(dark: bool) -> Color {
    if dark {
        Color::srgb(0xa09aab)
    } else {
        Color::srgb(0x746e69)
    }
}

pub(super) fn props(s: &State) -> &Value {
    s.ui.model_props.as_ref().unwrap_or(&Value::Null)
}

fn entries(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn wire_text(value: &Value) -> Cow<'_, str> {
    if let Some(text) = value.as_str() {
        return Cow::Borrowed(text);
    }
    if let Some(value) = value.as_number() {
        return Cow::Owned(value.to_string());
    }
    if value.is_array() {
        Cow::Owned(
            entries(value)
                .filter_map(|span| span["t"].as_str())
                .collect(),
        )
    } else {
        Cow::Borrowed("")
    }
}

pub(super) fn provider(id: &str) -> &str {
    id.split_once('/').map_or("", |(provider, _)| provider)
}

fn search_label(id: &str) -> &str {
    id.split_once('/').map_or(id, |(_, name)| name)
}

struct Model<'a> {
    id: &'a str,
    data: &'a Value,
}

impl Model<'_> {
    fn label(&self) -> Cow<'_, str> {
        let label = wire_text(&self.data["label"]);
        if label.is_empty() {
            Cow::Borrowed(search_label(self.id))
        } else {
            label
        }
    }

    fn matches(&self, scope: &str, query: &str, provider_label: &str) -> bool {
        if !scope.is_empty() && provider(self.id) != scope {
            return false;
        }
        let roles = || entries(&self.data["chips"]).filter_map(|chip| chip["text"].as_str());
        if let Some(role_query) = query.strip_prefix('@') {
            return roles().any(|role| role.to_lowercase().starts_with(role_query));
        }
        query.is_empty()
            || self.id.to_lowercase().contains(query)
            || self.label().to_lowercase().contains(query)
            || provider_label.to_lowercase().contains(query)
            || roles().any(|role| role.to_lowercase().contains(query))
    }
}

struct Scope<'a> {
    id: &'a str,
    data: &'a Value,
}

impl Scope<'_> {
    fn label(&self) -> Cow<'_, str> {
        let label = wire_text(&self.data["label"]);
        if self.id.is_empty() {
            Cow::Borrowed("全部模型")
        } else if label.is_empty() {
            Cow::Borrowed(self.id)
        } else {
            label
        }
    }
}

fn scopes(s: &State) -> Vec<Scope<'_>> {
    let mut scopes = vec![Scope {
        id: "",
        data: &Value::Null,
    }];
    if s.ui.model_picker.is_none() {
        return scopes;
    }
    for id in &s.ui.models {
        let name = provider(id);
        if name.is_empty() || scopes.iter().any(|scope| scope.id == name) {
            continue;
        }
        let data = entries(&props(s)["scopes"])
            .find(|scope| {
                scope["id"]
                    .as_str()
                    .and_then(|id| id.strip_prefix("provider:"))
                    == Some(name)
            })
            .unwrap_or(&Value::Null);
        scopes.push(Scope { id: name, data });
    }
    scopes
}

fn model_data<'a>(props: &'a Value, id: &str) -> Option<&'a Value> {
    if entries(&props["itemsDel"]).any(|deleted| deleted == id) {
        return None;
    }
    let data = entries(&props["itemsAdd"])
        .chain(entries(&props["items"]))
        .find(|item| item["id"] == id)
        .unwrap_or(&Value::Null);
    (data["disabled"] != true && !data["disabled"].is_string()).then_some(data)
}

fn models(s: &State) -> Vec<Model<'_>> {
    if s.ui.model_picker.is_none() {
        return Vec::new();
    }
    // The metadata is display-only. All row IDs come from the existing local allowlist.
    let query = s.controls.filter.text.trim().to_lowercase();
    let scopes = scopes(s);
    let scope = s.controls.provider.as_str();
    let scope = if scopes.iter().any(|entry| entry.id == scope) {
        scope
    } else {
        ""
    };
    let props = props(s);
    s.ui.models
        .iter()
        .filter_map(|id| {
            let model = Model {
                id,
                data: model_data(props, id)?,
            };
            let name = if query.is_empty() {
                Cow::Borrowed("")
            } else {
                scopes
                    .iter()
                    .find(|entry| entry.id == provider(id))
                    .map(Scope::label)
                    .unwrap_or_default()
            };
            model.matches(scope, &query, &name).then_some(model)
        })
        .collect()
}

fn current(s: &State, id: &str) -> bool {
    if let Some(current) = props(s)["current"].as_array() {
        return current.iter().any(|value| value == id);
    }
    // Snapshot fixtures and older mounts can carry the current label but not a distinct selector.
    s.ui.model == id
        || (s.ui.model == search_label(id)
            && s.ui
                .models
                .iter()
                .filter(|model| search_label(model) == s.ui.model)
                .take(2)
                .count()
                == 1)
}

fn selected(s: &State, rows: &[Model<'_>]) -> Option<usize> {
    s.controls
        .model_highlight
        .as_deref()
        .and_then(|id| rows.iter().position(|model| model.id == id))
        .or_else(|| {
            props(s)["selected"]
                .as_str()
                .and_then(|id| rows.iter().position(|model| model.id == id))
        })
        .or_else(|| rows.iter().position(|model| current(s, model.id)))
        .or_else(|| (!rows.is_empty()).then_some(0))
}

fn allowed(s: &State, node: &str, item: &str) -> bool {
    s.controls.menu == Some(Menu::ModelList)
        && s.ui.model_picker.as_deref() == Some(node)
        && !s.read_only
        && !s.show_approval
        && !s.controls.filter.is_composing()
        && !s.draft.is_composing()
        && s.ui.models.iter().any(|id| id == item)
        && model_data(props(s), item).is_some()
}

fn effort_level<'a>(s: &'a State, id: &str) -> Option<&'a Value> {
    let props = props(s);
    let level = &props["level"];
    (props["selected"] == id && level["detail"] == id).then_some(level)
}

fn step_allowed(level: &Value, step: &str) -> bool {
    level["disabled"].is_null() && entries(&level["steps"]).any(|entry| entry["id"] == step)
}

fn preview<'a>(s: &'a State, id: &str) -> Option<&'a str> {
    let (model, step) = s.controls.model_effort.as_ref()?;
    (model == id && step_allowed(effort_level(s, id)?, step)).then_some(step.as_str())
}

fn clear_preview(s: &mut State) {
    s.controls.model_effort = None;
    s.controls.pressed_item = None;
}

fn clear_other_preview(s: &mut State, id: &str) {
    if s.controls
        .model_effort
        .as_ref()
        .is_some_and(|(model, _)| model != id)
    {
        clear_preview(s);
    }
}

fn set_effort(s: &mut State, node: &str, id: &str, step: &str) {
    if !allowed(s, node, id)
        || !controls::active(s)
        || s.controls
            .model_highlight
            .as_deref()
            .is_some_and(|highlight| highlight != id)
    {
        return;
    }
    let Some(level) = effort_level(s, id).filter(|level| step_allowed(level, step)) else {
        return;
    };
    if level["value"] == step {
        s.controls.model_effort = None;
    } else if preview(s, id) != Some(step) {
        s.controls.model_effort = Some((id.to_owned(), step.to_owned()));
    }
}

fn keyboard_effort(s: &mut State, node: &str, id: &str, key: &Key) {
    let Some(level) = effort_level(s, id) else {
        return;
    };
    let Some(steps) = level["steps"].as_array() else {
        return;
    };
    let current = preview(s, id).or_else(|| level["value"].as_str());
    let Some(index) = steps.iter().position(|step| step["id"].as_str() == current) else {
        return;
    };
    let next = match key {
        Key::Left => index.saturating_sub(1),
        Key::Right => (index + 1).min(steps.len() - 1),
        Key::Home => 0,
        Key::End => steps.len() - 1,
        _ => return,
    };
    if next != index
        && let Some(step) = steps[next]["id"].as_str().map(str::to_owned)
    {
        set_effort(s, node, id, &step);
    }
}

pub(super) fn highlight(s: &mut State, tx: &mut Tx, node: &str, id: &str) {
    if let Some(index) = models(s).iter().position(|model| model.id == id) {
        highlight_at(s, tx, node, id.to_owned(), index);
    }
}

fn highlight_at(s: &mut State, tx: &mut Tx, node: &str, id: String, index: usize) {
    if !allowed(s, node, &id) {
        return;
    }
    clear_other_preview(s, &id);
    s.controls.model_plot = false;
    let ring = crate::shell::keep_ring(tx);
    tx.focus("picker-filter", ring);
    tx.scroll_into_view_in("picker-options", format!("picker-item-{index}"));
    if s.ui.model_props.is_some() && props(s)["selected"] != id.as_str() && controls::active(s) {
        s.intent = Some(Intent::Complete(node.to_owned(), id.clone()));
    }
    s.controls.model_highlight = Some(id);
}

fn activate(s: &mut State, tx: &mut Tx, node: &str, id: &str) {
    if !allowed(s, node, id) || !controls::active(s) {
        return;
    }
    s.intent = if s.controls.model_effort.is_some() {
        let Some(step) = preview(s, id) else {
            clear_preview(s);
            return;
        };
        let value = serde_json::to_string(&(id, step)).expect("model effort contains only strings");
        Some(Intent::ActionValue("confirm-level", node.to_owned(), value))
    } else {
        Some(Intent::Activate(node.to_owned(), id.to_owned()))
    };
    s.controls.pending_picker = None;
    dismiss(s, tx);
    tx.focus("editor", false);
}

fn query_changed(s: &mut State, tx: &mut Tx) {
    clear_preview(s);
    if s.controls.filter.is_composing() {
        return;
    }
    s.controls.model_highlight = None;
    s.controls.model_plot = false;
    tx.scroll_to_y("picker-options", 0.);
}

fn set_scope(s: &mut State, tx: &mut Tx, scope: &str) {
    if s.controls.menu == Some(Menu::ModelList)
        && !s.controls.filter.is_composing()
        && scopes(s).iter().any(|entry| entry.id == scope)
    {
        s.controls.provider.clear();
        s.controls.provider.push_str(scope);
        query_changed(s, tx);
        let ring = crate::shell::keep_ring(tx);
        tx.focus("picker-filter", ring);
    }
}

pub(super) fn key(s: &mut State, event: &KeyEvent, tx: &mut Tx) -> bool {
    if s.controls.filter.is_composing() {
        return false;
    }
    let focused = tx.focused();
    match event.key {
        Key::Escape => {
            clear_preview(s);
            if s.controls.model_plot {
                s.controls.model_plot = false;
                tx.focus("picker-filter", true);
            } else {
                open(s, tx, Menu::Model);
            }
            return true;
        }
        Key::Enter
            if matches!(
                focused,
                Some("backToEffort" | "model-plot" | "model-effort-select")
            ) || focused.is_some_and(|key| {
                key.starts_with("provider-") || key.starts_with("frontier-point-")
            }) =>
        {
            return false;
        }
        Key::Down if event.mods.alt && frontier::available(s) && width(s) <= TWO_PANES => {
            if !tx.key_repeat() {
                toggle_plot(s, tx);
            }
            return true;
        }
        Key::Tab if !event.mods.ctrl && !event.mods.cmd && !event.mods.alt && !event.mods.logo => {
            let scopes = scopes(s);
            if scopes.len() > 1 {
                let index = scopes
                    .iter()
                    .position(|scope| scope.id == s.controls.provider)
                    .unwrap_or(0);
                let index = (index
                    + if event.mods.shift {
                        scopes.len() - 1
                    } else {
                        1
                    })
                    % scopes.len();
                let id = scopes[index].id.to_owned();
                set_scope(s, tx, &id);
                tx.scroll_into_view_in("provider-rail", format!("provider-{index}"));
                return true;
            }
            return false;
        }
        _ => (),
    }
    let rows = models(s);
    let Some(index) = selected(s, &rows) else {
        return event.key == Key::Enter;
    };
    let effort_key = !event.mods.alt
        && !event.mods.cmd
        && !event.mods.ctrl
        && !event.mods.logo
        && (matches!(event.key, Key::Left | Key::Right)
            && (event.mods.shift
                || focused == Some("model-effort")
                || s.controls.filter.text.is_empty())
            || matches!(event.key, Key::Home | Key::End) && focused == Some("model-effort"));
    if effort_key {
        if let Some(node) = s.ui.model_picker.clone() {
            let id = rows[index].id.to_owned();
            if effort_level(s, &id).is_some() {
                keyboard_effort(s, &node, &id, &event.key);
            } else if matches!(event.key, Key::Left | Key::Right) && props(s)["level"].is_object() {
                highlight_at(s, tx, &node, id, index);
            }
        }
        return true;
    }
    let last = rows.len() - 1;
    let next = match event.key {
        Key::Enter => index,
        Key::Down => (index + 1).min(last),
        Key::Up => index.saturating_sub(1),
        Key::PageDown => (index + 7).min(last),
        Key::PageUp => index.saturating_sub(7),
        Key::Home if focused != Some("picker-filter") => 0,
        Key::End if focused != Some("picker-filter") => last,
        _ => return false,
    };
    let id = rows[next].id.to_owned();
    if let Some(node) = s.ui.model_picker.clone() {
        if event.key == Key::Enter {
            if !tx.key_repeat() {
                activate(s, tx, &node, &id);
            }
        } else {
            highlight_at(s, tx, &node, id, next);
        }
    }
    true
}

fn buttons(s: &State) -> bool {
    controls::active(s) && !s.show_approval && !s.controls.filter.is_composing()
}

fn mark(id: &str, data: &Value, size: f32, color: Color) -> El {
    if let Some(logo) = provider_logo(id) {
        return icon(logo, size).color(color);
    }
    if let Some(text) = data["mark"]["text"]
        .as_str()
        .filter(|text| !text.is_empty())
    {
        return row()
            .size(size, size)
            .radius(5.)
            .center()
            .fill(color.alpha(0.12))
            .child(caption(text, 9., 600., color).truncate());
    }
    let name = match data["icon"].as_str() {
        Some("cpu" | "model") => "box",
        Some("users") => "agents",
        _ => "box",
    };
    glyph(name, size, color)
}

pub(super) fn trigger_mark(s: &State, color: Color) -> El {
    let mounted = props(s);
    let id = entries(&mounted["current"])
        .filter_map(Value::as_str)
        .find(|id| s.ui.model == *id || search_label(id) == s.ui.model)
        .or_else(|| {
            let mut current = entries(&mounted["current"]).filter_map(Value::as_str);
            let first = current.next();
            first.filter(|_| current.next().is_none())
        })
        .unwrap_or(&s.ui.model);
    let data = model_data(mounted, id).unwrap_or(&Value::Null);
    mark(provider(id), data, 14., color)
}

fn scope_button(s: &State, scope: &Scope<'_>, index: usize, width: f32) -> El {
    let p = palette(s.ui.dark);
    let label = scope.label();
    let id = scope.id.to_owned();
    let chosen = id == s.controls.provider;
    let visual = if id.is_empty() {
        icon(&GROUP, 18.).color(if chosen { p.ink } else { dim(s.ui.dark) })
    } else {
        mark(scope.id, scope.data, 18., p.ink)
    };
    actionable(
        s,
        row()
            .key(format!("provider-{index}"))
            .size(width, if id.is_empty() { HEADER - 1. } else { 32. })
            .min_h(if id.is_empty() { HEADER - 1. } else { 32. })
            .center()
            .radius(9.)
            .label(label.as_ref())
            .help(label.as_ref())
            .a11y_selected(chosen)
            .fill(if chosen && !id.is_empty() {
                p.ink.alpha(0.07)
            } else {
                rune::Color::TRANSPARENT
            })
            .hover_fill(p.hover)
            .press_fill(p.picked)
            .child(visual),
        true,
    )
    .preserve_focus_on_press(true)
    .on_press(move |s: &mut State, tx: &mut Tx| {
        let next = if id == s.controls.provider { "" } else { &id };
        set_scope(s, tx, next);
    })
}

fn chip(data: &Value, p: Palette, muted: Color) -> Option<El> {
    let text = data["text"].as_str()?;
    let free = text == "free";
    let ok = Color::srgb(0x7d964b);
    let dot = match text {
        "task" | "smol" => Color::srgb(0x678bad),
        "vision" => Color::srgb(0xc58a22),
        _ => match data["tone"].as_str() {
            Some("warning") => Color::srgb(0xbd8137),
            Some("success") => ok,
            Some("accent") => p.violet,
            _ => Color::srgb(0x82997c),
        },
    };
    let mut badge = row()
        .h(17.)
        .min_w(0.)
        .gap(4.)
        .center_y()
        .px(5.)
        .radius(5.)
        .fill(if free {
            ok.alpha(0.085)
        } else {
            p.ink.alpha(0.07)
        });
    if !free && data["dot"].is_string() {
        badge = badge.child(el().size(6., 6.).radius(3.).fill(dot));
    }
    Some(badge.child(caption(text, 11., 400., if free { ok } else { muted }).truncate()))
}

struct Columns {
    compact: bool,
    roles: usize,
    int: bool,
    speed: bool,
}

impl Columns {
    fn metric(&self) -> f32 {
        if self.compact { 37. } else { 48. }
    }

    fn status(&self) -> f32 {
        if self.roles == 0 { 22. } else { 18. }
    }

    fn inset(&self) -> f32 {
        if self.compact { 4. } else { 10. }
    }
}

fn model_row(s: &State, model: &Model<'_>, i: usize, selected: bool, columns: &Columns) -> El {
    let p = palette(s.ui.dark);
    let current = current(s, model.id);
    let label = model.label();
    let node = s.ui.model_picker.clone().unwrap_or_default();
    let muted = dim(s.ui.dark);
    let mut name = caption(
        label.as_ref(),
        if columns.compact { 13. } else { 14. },
        400.,
        p.ink,
    )
    .min_w(0.)
    .shrink()
    .truncate();
    let query = s.controls.filter.text.trim();
    if !query.is_empty()
        && !query.starts_with('@')
        && let Some(start) = label
            .as_bytes()
            .windows(query.len())
            .position(|word| word.eq_ignore_ascii_case(query.as_bytes()))
    {
        name = name.text_highlight(rune::TextHighlight::new(
            start..start + query.len(),
            p.violet.alpha(0.23),
        ));
    }
    let mut content = row()
        .grow(1.)
        .min_w(0.)
        .gap(7.)
        .center_y()
        .clip_x()
        .child(name);
    if columns.roles > 0 {
        let mut badges = row().min_w(0.).gap(4.).center_y().clip_x();
        if columns.compact {
            badges = badges.max_w(54.).shrink();
        }
        for entry in entries(&model.data["chips"])
            .chain(entries(&model.data["badges"]))
            .take(columns.roles)
        {
            if let Some(view) = chip(entry, p, muted) {
                badges = badges.child(view);
            }
        }
        content = content.child(badges);
    }
    let mut help = model.id.to_owned();
    for field in [&model.data["title"], &model.data["detail"]] {
        let value = wire_text(field);
        if !value.is_empty() && value != model.id {
            help.push_str(" · ");
            help.push_str(&value);
        }
    }
    for field in entries(&model.data["chips"]).chain(entries(&model.data["badges"])) {
        if let Some(label) = field["title"].as_str().or_else(|| field["text"].as_str()) {
            help.push_str(" · ");
            help.push_str(label);
        }
    }
    let mut item = row()
        .key(format!("picker-item-{i}"))
        .w_full()
        .h(ROW)
        .min_h(ROW)
        .center_y()
        .pl(10.)
        .radius(9.)
        .a11y_selected(selected)
        .help(help)
        .fill(if selected {
            p.ink.alpha(0.08)
        } else {
            Color::TRANSPARENT
        })
        .child(row().w(if columns.compact { 23. } else { 27. }).child(mark(
            provider(model.id),
            model.data,
            17.,
            p.ink,
        )))
        .child(content);
    for (shown, field) in [(columns.int, "int"), (columns.speed, "speed")] {
        if shown {
            let value = wire_text(&model.data["facts"][field]);
            item = item.child(
                row().w(columns.metric()).center().child(
                    caption(value.as_ref(), 13., 400., muted)
                        .font_features([(*b"tnum", 1)])
                        .truncate(),
                ),
            );
        }
    }
    let status = row().w(columns.status()).center();
    let status = if current {
        status.child(
            glyph(
                "check",
                14.,
                Color::srgb(if s.ui.dark { 0x60c9b1 } else { 0x008f68 }),
            )
            .icon_stroke_scale(1.25)
            .label("当前模型"),
        )
    } else {
        status
    };
    let enabled = buttons(s);
    if enabled {
        item = item.hover_fill(p.hover).press_fill(p.picked);
    } else {
        item = item.opacity(0.5);
    }
    item = actionable(s, item.child(status), enabled).preserve_focus_on_press(true);
    bound_press(item, model.id, move |s, tx, id| {
        if models(s).get(i).is_some_and(|model| model.id == id) {
            clear_other_preview(s, id);
            activate(s, tx, &node, id);
        }
    })
}

fn toggle_plot(s: &mut State, tx: &mut Tx) {
    s.controls.model_plot = !s.controls.model_plot;
    let ring = crate::shell::keep_ring(tx);
    tx.focus("picker-filter", ring);
}

pub(super) fn width(s: &State) -> f32 {
    (s.conversation_width() - 28.).clamp(0., 1160.)
}

fn effort_footer(s: &State, node: &str, id: &str) -> Option<El> {
    let p = palette(s.ui.dark);
    let button = |key, text, enabled| {
        actionable(
            s,
            row()
                .key(key)
                .h(28.)
                .px(9.)
                .radius(8.)
                .center()
                .hover_fill(p.hover)
                .press_fill(p.picked)
                .child(caption(
                    text,
                    12.,
                    500.,
                    if enabled { p.ink } else { p.muted },
                )),
            enabled && buttons(s),
        )
    };
    let Some(level) = effort_level(s, id) else {
        if !props(s)["level"].is_object() {
            return None;
        }
        let node = node.to_owned();
        return Some(bound_press(
            button("model-effort-select", "调整档位", true),
            id,
            move |s, tx, id| highlight(s, tx, &node, id),
        ));
    };
    let pending = preview(s, id);
    let current = pending.or_else(|| level["value"].as_str())?;
    let drag_node = node.to_owned();
    let drag_id = id.to_owned();
    let meter = effort::mounted_meter(
        s,
        level,
        id,
        current,
        buttons(s) && !s.draft.is_composing() && level["disabled"].is_null(),
        move |s, phase, step| {
            if phase == &Phase::Down && allowed(s, &drag_node, &drag_id) {
                s.controls.pressed_item = Some((s.ui.current.clone(), drag_node.clone()));
            }
            let held = s
                .controls
                .pressed_item
                .as_ref()
                .is_some_and(|(root, node)| root == &s.ui.current && node == &drag_node);
            if held {
                set_effort(s, &drag_node, &drag_id, step);
                if phase == &Phase::Up {
                    s.controls.pressed_item = None;
                }
            }
        },
    )?;
    let node = node.to_owned();
    let confirm = bound_press(
        button("model-effort-confirm", "确认", pending.is_some()),
        id,
        move |s, tx, id| {
            if s.controls
                .model_effort
                .as_ref()
                .is_some_and(|(model, _)| model == id)
            {
                activate(s, tx, &node, id);
            }
        },
    );
    Some(
        row()
            .grow(1.)
            .min_w(0.)
            .gap(6.)
            .center_y()
            .child(meter.grow(1.))
            .child(confirm),
    )
}

pub(super) fn body(s: &State, width: f32) -> El {
    let p = palette(s.ui.dark);
    let muted = dim(s.ui.dark);
    let hair = p.ink.alpha(0.09);
    let chart = frontier::available(s);
    let beside = chart && width > TWO_PANES;
    let plot = chart && !beside && s.controls.model_plot;
    let rows = models(s);
    let selected = selected(s, &rows);
    let selected_id = selected.map(|i| rows[i].id);
    let list_width = if beside {
        (width - 9.) * 1.14 / 2.14
    } else {
        width
    };
    let columns = Columns {
        compact: list_width <= COMPACT,
        roles: if list_width <= MINIMAL {
            0
        } else if list_width <= COMPACT {
            1
        } else {
            3
        },
        int: list_width > MINIMAL && rows.iter().any(|m| !m.data["facts"]["int"].is_null()),
        speed: list_width > MINIMAL && rows.iter().any(|m| !m.data["facts"]["speed"].is_null()),
    };
    let rail_w = if columns.compact { 40. } else { 48. };
    let scopes = scopes(s);
    let rail = scopes.len() > 1;
    let back = actionable(
        s,
        row()
            .key("backToEffort")
            .size(rail_w, 36.)
            .center()
            .radius(10.)
            .label("返回当前模型")
            .help("返回当前模型")
            .hover_fill(p.hover)
            .press_fill(p.picked)
            .child(glyph("arrow-left", 16., muted)),
        true,
    )
    .on_press(|s: &mut State, tx: &mut Tx| open(s, tx, Menu::Model));
    let mut header = row()
        .w_full()
        .h(HEADER - 1.)
        .center_y()
        .pr(if chart && !beside {
            5.
        } else {
            columns.status() + columns.inset()
        });
    if rail {
        header = header
            .child(scope_button(s, &scopes[0], 0, rail_w - 1.))
            .child(el().w(1.).h_full().fill(hair));
    }
    header = header.child(
        row()
            .grow(1.)
            .min_w(0.)
            .center_y()
            .pl(columns.inset() + 9.)
            .pr(5.)
            .gap(if columns.compact { 6. } else { 9. })
            .child(glyph("search", 15., muted))
            .child(
                text_input(
                    &s.controls.filter,
                    crate::skin::font(if columns.compact { 12. } else { 13.5 }, 400.),
                )
                .key("picker-filter")
                .single_line()
                .cursor(Cursor::Text)
                .label("搜索模型或角色")
                .placeholder("搜索模型，输入 @ 查找角色", muted)
                .color(p.ink)
                .caret_color(p.violet)
                .grow(1.)
                .min_w(0.)
                .on_edit(|s: &mut State| &mut s.controls.filter)
                .on_input_change(query_changed),
            ),
    );
    for (shown, label) in [(columns.int, "Int"), (columns.speed, "t/s")] {
        if shown {
            header = header.child(
                row()
                    .w(columns.metric())
                    .center()
                    .child(caption(label, 12., 400., muted)),
            );
        }
    }
    if chart && !beside {
        let label = if plot {
            "显示模型列表"
        } else {
            "显示模型对比图"
        };
        header = header.child(
            actionable(
                s,
                row()
                    .key("model-plot")
                    .size(26., 28.)
                    .center()
                    .radius(7.)
                    .label(label)
                    .help(format!("{label} · Alt+↓"))
                    .a11y_selected(plot)
                    .fill(if plot { p.hover } else { Color::TRANSPARENT })
                    .hover_fill(p.hover)
                    .press_fill(p.picked)
                    .child(if plot {
                        glyph("layers", 16., p.ink)
                    } else {
                        icon(&PLOT, 16.).color(p.ink)
                    }),
                true,
            )
            .on_press(toggle_plot),
        );
    }
    let height = (s.ui.height - 196. - s.ui.draft_rise).clamp(156., 370.);
    let budget = height - HEADER - FOOTER;
    let mut pane = col()
        .w(list_width)
        .h_full()
        .min_h(0.)
        .min_w(0.)
        .child(header)
        .child(el().w_full().h(1.).fill(hair));
    if plot {
        pane = pane.child(frontier::view(
            s,
            list_width,
            budget,
            false,
            selected_id,
            |id| rows.iter().any(|m| m.id == id),
        ));
    } else {
        let mut body = row().w_full().grow(1.).min_w(0.).min_h(0.);
        if rail {
            let mut providers = col()
                .key("provider-rail")
                .w(rail_w - 1.)
                .h_full()
                .min_h(0.)
                .py(6.)
                .gap(1.)
                .center_y()
                .scroll(rune::ScrollSpec::default());
            for (i, scope) in scopes.iter().enumerate().skip(1) {
                providers = providers.child(scope_button(s, scope, i, 34.));
            }
            body = body.child(providers).child(el().w(1.).fill(hair));
        }
        let mut list = col()
            .key("picker-options")
            .grow(1.)
            .h_full()
            .min_w(0.)
            .min_h(0.)
            .px(columns.inset())
            .pt(4.)
            .pb(6.)
            .scroll(rune::ScrollSpec::default());
        if rows.is_empty() {
            let hint = if s.controls.pending_picker.is_some() && s.ui.model_picker.is_none() {
                "正在获取模型…"
            } else if s.ui.model_picker.is_none() {
                "当前无法切换模型"
            } else {
                "没有匹配的模型"
            };
            list = list.child(caption(hint, 13., 400., muted).py(4.).px(10.));
        } else {
            let scope = scopes
                .iter()
                .find(|scope| !scope.id.is_empty() && scope.id == s.controls.provider);
            let heading = if !s.controls.filter.text.trim().is_empty() {
                Cow::Borrowed("搜索结果")
            } else {
                scope.map(Scope::label).unwrap_or(Cow::Borrowed("全部模型"))
            };
            list = list.child(
                row()
                    .h(29.)
                    .min_h(29.)
                    .px(10.)
                    .gap(7.)
                    .center_y()
                    .child(caption(heading, 13., 400., muted))
                    .child(
                        caption(rows.len().to_string(), 11., 400., muted)
                            .font_features([(*b"tnum", 1)]),
                    ),
            );
            for (i, model) in rows.iter().enumerate() {
                list = list.child(model_row(s, model, i, selected == Some(i), &columns));
            }
        }
        pane = pane.child(body.child(list));
    }
    let mut footer = row().w_full().h(FOOTER - 1.).pr(13.).center_y().child(back);
    if let (Some(id), Some(node)) = (selected_id, s.ui.model_picker.as_deref())
        && let Some(track) = effort_footer(s, node, id)
    {
        footer = footer.child(track);
    }
    pane = pane.child(el().w_full().h(1.).fill(hair)).child(footer);

    let frame = |panel: El, width| {
        let tint = if s.ui.dark {
            Color::srgb(0x191326).alpha(0.94)
        } else {
            Color::srgb(0xfffefb).alpha(0.962)
        };
        glass(panel, s.ui.frost(), width, RADIUS, Glass::Popover)
            .fill(tint)
            .border(1., hair)
            .backdrop_blur(BackdropBlur::new(25.))
            .clip_rounded(RADIUS)
    };
    let mut sheet = row()
        .w_full()
        .h(height)
        .min_h(0.)
        .gap(9.)
        .child(frame(pane, list_width));
    if beside {
        let plot_width = width - list_width - 9.;
        sheet = sheet.child(frame(
            frontier::view(s, plot_width, height, true, selected_id, |id| {
                rows.iter().any(|m| m.id == id)
            }),
            plot_width,
        ));
    }
    sheet
}
