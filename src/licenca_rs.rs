//! Remote Speed: limite de uso sem licença.
//!
//! O computador ACESSADO pergunta ao serviço de licenças (remoto.rninfocell.com.br/licenca)
//! se a sessão pode começar e por quanto tempo. As regras ficam no servidor
//! (veja remote-speed/LICENCIAMENTO.md); aqui só aplicamos a resposta.
use hbb_common::{log, serde_json, tokio};
use std::time::Duration;

const BASE: &str = "https://remoto.rninfocell.com.br/licenca";
/// Se o serviço não responder, a sessão segue no limite grátis (10 minutos).
const SEGUNDOS_SEM_RESPOSTA: u64 = 600;

pub struct Decisao {
    pub permitido: bool,
    /// `None` = sem limite (os dois lados licenciados).
    pub segundos: Option<u64>,
    pub mensagem: String,
    pub sid: String,
}

fn sem_resposta() -> Decisao {
    Decisao {
        permitido: true,
        segundos: Some(SEGUNDOS_SEM_RESPOSTA),
        mensagem:
            "Não foi possível conferir a licença agora. Esta sessão vai durar até 10 minutos."
                .to_owned(),
        sid: String::new(),
    }
}

async fn chamar(rota: &str, corpo: serde_json::Value) -> Option<serde_json::Value> {
    let url = format!("{}/{}", BASE, rota);
    match tokio::time::timeout(
        Duration::from_secs(8),
        crate::common::post_request(url, corpo.to_string(), ""),
    )
    .await
    {
        Ok(Ok(txt)) => serde_json::from_str(&txt).ok(),
        Ok(Err(e)) => {
            log::warn!("licença: falha em {}: {}", rota, e);
            None
        }
        Err(_) => {
            log::warn!("licença: tempo esgotado em {}", rota);
            None
        }
    }
}

/// `tecnico` = ID de quem está acessando; `acessado` = ID deste computador.
pub async fn iniciar(tecnico: &str, acessado: &str) -> Decisao {
    let v = match chamar(
        "sessao/iniciar",
        serde_json::json!({ "tecnico": tecnico, "acessado": acessado }),
    )
    .await
    {
        Some(v) if v["ok"].as_bool() == Some(true) => v,
        _ => return sem_resposta(),
    };
    let mensagem = v["mensagem"].as_str().unwrap_or_default().to_owned();
    let sid = v["sid"].as_str().unwrap_or_default().to_owned();
    if v["permitido"].as_bool() != Some(true) {
        return Decisao {
            permitido: false,
            segundos: Some(0),
            mensagem,
            sid,
        };
    }
    if v["ilimitado"].as_bool() == Some(true) {
        return Decisao {
            permitido: true,
            segundos: None,
            mensagem,
            sid,
        };
    }
    Decisao {
        permitido: true,
        segundos: Some(v["segundos"].as_u64().unwrap_or(SEGUNDOS_SEM_RESPOSTA)),
        mensagem,
        sid,
    }
}

pub fn encerrar(sid: String) {
    if sid.is_empty() {
        return;
    }
    tokio::spawn(async move {
        chamar("sessao/encerrar", serde_json::json!({ "sid": sid })).await;
    });
}
