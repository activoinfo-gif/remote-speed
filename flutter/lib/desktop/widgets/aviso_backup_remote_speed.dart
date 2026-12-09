// Remote Speed: aviso de backup preventivo agendado pela loja.
// A cada minuto pergunta ao servidor se há backup na hora para este computador.
// Se houver, traz a janela para frente e pede autorização ao cliente.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_hbb/common.dart';
import 'package:flutter_hbb/models/platform_model.dart';
import 'package:http/http.dart' as http;
import 'package:window_manager/window_manager.dart';

const _kBase = 'https://remoto.rninfocell.com.br/licenca';
Timer? _timer;
bool _mostrando = false;

void iniciarAvisoBackup(BuildContext Function() contexto) {
  _timer?.cancel();
  Future.delayed(const Duration(seconds: 15), () => _verificar(contexto));
  _timer = Timer.periodic(const Duration(minutes: 1), (_) => _verificar(contexto));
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
  final r = await _post('backup/pendente', {'id': id});
  if (r == null || r['pendente'] != true) return;
  _mostrando = true;
  try {
    try {
      if (await windowManager.isMinimized()) await windowManager.restore();
      await windowManager.show();
      await windowManager.focus();
    } catch (_) {}
    final pastas = (r['pastas'] as List).map((e) => e.toString()).toList();
    final nota = (r['nota'] ?? '').toString();
    final loja = (r['loja'] ?? '').toString();
    final ctx = _contexto(contexto);
    if (ctx == null) throw 'sem tela disponivel para o aviso';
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
