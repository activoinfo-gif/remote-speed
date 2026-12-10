// Remote Speed: aviso de backup preventivo agendado pela loja.
// A cada minuto pergunta ao servidor se há backup na hora para este computador.
// Se houver, traz a janela para frente e pede autorização ao cliente.
import 'dart:async';
import 'dart:convert';
import 'dart:io' show pid;

import 'package:flutter/material.dart';
import 'package:flutter_hbb/common.dart';
import 'package:flutter_hbb/models/platform_model.dart';
import 'package:http/http.dart' as http;
import 'package:window_manager/window_manager.dart';

const _kBase = 'https://remoto.rninfocell.com.br/licenca';
Timer? _timer;
bool _mostrando = false;
final _jaAvisadoInvisivel = <dynamic>{};

void iniciarAvisoBackup(BuildContext Function() contexto) {
  _timer?.cancel();
  for (final seg in [2, 5, 10]) {
    Future.delayed(Duration(seconds: seg), () => _verificar(contexto));
  }
  _timer = Timer.periodic(const Duration(minutes: 1), (_) => _verificar(contexto));
  // O ícone da bandeja traz a janela para frente quando há backup: confere na hora.
  if (_ouvinte != null) windowManager.removeListener(_ouvinte!);
  _ouvinte = _AoMostrarJanela(() => _verificar(contexto));
  windowManager.addListener(_ouvinte!);
}

_AoMostrarJanela? _ouvinte;
DateTime _ultimaPorJanela = DateTime(2000);

class _AoMostrarJanela with WindowListener {
  final void Function() aoMostrar;
  _AoMostrarJanela(this.aoMostrar);
  void _talvez() {
    final agora = DateTime.now();
    if (agora.difference(_ultimaPorJanela).inSeconds < 20) return;
    _ultimaPorJanela = agora;
    aoMostrar();
  }

  @override
  void onWindowFocus() => _talvez();
  @override
  void onWindowRestore() => _talvez();
}

Future<Map<String, dynamic>?> _post(String rota, Map<String, dynamic> corpo) async {
  try {
    final r = await http
        .post(Uri.parse('$_kBase/$rota'),
            headers: {'Content-Type': 'application/json'}, body: jsonEncode(corpo))
        .timeout(const Duration(seconds: 10));
    return jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>;
  } catch (_) {
    return null;
  }
}

Future<void> _verificar(BuildContext Function() contexto) async {
  if (_mostrando) return;
  final id = (await bind.mainGetMyId()).replaceAll(' ', '');
  if (id.isEmpty) return;
  final r = await _post('backup/pendente', {'id': id, 'marcar': false});
  if (r == null || r['pendente'] != true) return;
  _mostrando = true;
  try {
    try {
      if (await windowManager.isMinimized()) await windowManager.restore();
      await windowManager.setAlwaysOnTop(true);
      await windowManager.show();
      await windowManager.focus();
    } catch (_) {}
    var visivel = false;
    try {
      visivel = await windowManager.isVisible();
    } catch (_) {}
    final ctx = _contexto(contexto);
    if (!visivel || ctx == null) {
      if (!_jaAvisadoInvisivel.add(r['agenda'])) return;
      await _post('backup/resultado', {
        'id': id,
        'agenda': r['agenda'],
        'resultado': 'info',
        'detalhe': 'janela nao ficou visivel (processo $pid, visivel=$visivel, tela=${ctx != null})',
      });
      return;
    }
    final ok = await _post('backup/exibindo',
        {'id': id, 'agenda': r['agenda'], 'detalhe': 'processo $pid'});
    if (ok == null || ok['ok'] != true) return;
    final pastas = (r['pastas'] as List).map((e) => e.toString()).toList();
    final nota = (r['nota'] ?? '').toString();
    final loja = (r['loja'] ?? '').toString();
    final resposta = await showDialog<bool>(
      context: ctx,
      barrierDismissible: false,
      builder: (c) => AlertDialog(
        title: const Text('Backup preventivo agendado'),
        content: SizedBox(
          width: 420,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(loja.isNotEmpty
                  ? 'A assistência técnica ($loja) agendou um backup de segurança dos seus arquivos para agora.'
                  : 'A sua assistência técnica agendou um backup de segurança dos seus arquivos para agora.'),
              const SizedBox(height: 12),
              const Text('Pastas:', style: TextStyle(fontWeight: FontWeight.bold)),
              ...pastas.map((p) => Text('• $p')),
              if (nota.isNotEmpty) ...[
                const SizedBox(height: 12),
                Text(nota, style: const TextStyle(fontStyle: FontStyle.italic)),
              ],
              const SizedBox(height: 12),
              const Text('Você autoriza fazer o backup agora? Se preferir, tentamos de novo amanhã no mesmo horário.'),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(c).pop(false), child: const Text('Agora não')),
          ElevatedButton(onPressed: () => Navigator.of(c).pop(true), child: const Text('Autorizar agora')),
        ],
      ),
    );
    await _post('backup/resultado', {
      'id': id,
      'agenda': r['agenda'],
      'resultado': resposta == true ? 'autorizado' : 'recusado',
    });
    if (resposta == true) {
      final c2 = _contexto(contexto);
      if (c2 != null) await showDialog(
        context: c2,
        builder: (c) => AlertDialog(
          title: const Text('Obrigado!'),
          content: const Text('A assistência técnica foi avisada e vai fazer o backup dos seus arquivos.'),
          actions: [ElevatedButton(onPressed: () => Navigator.of(c).pop(), child: const Text('OK'))],
        ),
      );
    }
  } catch (e) {
    // Avisa a loja que o aviso não pôde ser mostrado (aparece no histórico da agenda).
    await _post('backup/resultado', {
      'id': id,
      'agenda': r['agenda'],
      'resultado': 'falhou',
      'detalhe': 'aviso nao exibido: ${e.toString().split('\n').first}',
    });
  } finally {
    _mostrando = false;
    try {
      await windowManager.setAlwaysOnTop(false);
    } catch (_) {}
  }
}

BuildContext? _contexto(BuildContext Function() contexto) {
  final g = globalKey.currentContext;
  if (g != null && g.mounted) return g;
  try {
    final c = contexto();
    if (c.mounted) return c;
  } catch (_) {}
  return null;
}
