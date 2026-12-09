// Remote Speed: tela da licença (Configurações > Sobre).
// Conversa com o serviço de licenças em https://remoto.rninfocell.com.br/licenca/
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_hbb/models/platform_model.dart';
import 'package:http/http.dart' as http;
import 'package:url_launcher/url_launcher_string.dart';

const _kBase = 'https://remoto.rninfocell.com.br/licenca';
const _kOpcaoChave = 'rs-licenca-chave';
const _kComprar = 'https://rn.rninfocell.com.br/';

class LicencaRemoteSpeed extends StatefulWidget {
  const LicencaRemoteSpeed({Key? key}) : super(key: key);

  @override
  State<LicencaRemoteSpeed> createState() => _LicencaRemoteSpeedState();
}

class _LicencaRemoteSpeedState extends State<LicencaRemoteSpeed> {
  final _chave = TextEditingController();
  String _id = '';
  bool _carregando = true;
  bool _licenciado = false;
  String _situacao = '';
  String _mensagem = '';
  bool _erro = false;

  @override
  void initState() {
    super.initState();
    _carregar();
  }

  @override
  void dispose() {
    _chave.dispose();
    super.dispose();
  }

  Future<Map<String, dynamic>> _post(String rota, Map<String, dynamic> corpo) async {
    final r = await http
        .post(Uri.parse('$_kBase/$rota'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode(corpo))
        .timeout(const Duration(seconds: 10));
    return jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>;
  }

  String _dataBR(String iso) => iso.split('-').reversed.join('/');

  Future<void> _carregar() async {
    setState(() => _carregando = true);
    try {
      _id = (await bind.mainGetMyId()).replaceAll(' ', '');
      _chave.text = bind.mainGetLocalOption(key: _kOpcaoChave);
      final r = await _post('status', {'id': _id});
      _licenciado = r['licenciado'] == true;
      _situacao = _licenciado
          ? 'Licenciado até ${_dataBR(r['validade'].toString())} (código ${r['codigo']})'
          : 'Sem licença: cada acesso dura até 10 minutos, com espera entre um acesso e outro.';
    } catch (e) {
      _situacao = 'Não foi possível consultar a licença agora. Verifique a internet.';
    }
    if (mounted) setState(() => _carregando = false);
  }

  Future<void> _ativar({bool desativar = false}) async {
    final chave = _chave.text.trim();
    if (chave.isEmpty) {
      setState(() {
        _mensagem = 'Cole a chave de ativação que você recebeu por e-mail.';
        _erro = true;
      });
      return;
    }
    setState(() {
      _carregando = true;
      _mensagem = '';
    });
    try {
      String nome = '';
      try {
        nome = (jsonDecode(bind.mainGetLoginDeviceInfo())['name'] ?? '').toString();
      } catch (_) {}
      final r = await _post(desativar ? 'desativar' : 'ativar',
          {'chave': chave, 'id': _id, 'nome': nome});
      _erro = r['ok'] != true;
      if (_erro) {
        _mensagem = (r['motivo'] ?? 'Não foi possível ativar.').toString();
      } else if (desativar) {
        _mensagem = 'Este computador saiu da licença e a vaga ficou livre.';
        await bind.mainSetLocalOption(key: _kOpcaoChave, value: '');
        _chave.clear();
      } else {
        _mensagem =
            'Ativado! Licença de ${r['maquinas']} máquina(s) para ${r['email']}.';
        await bind.mainSetLocalOption(key: _kOpcaoChave, value: chave);
      }
    } catch (e) {
      _mensagem = 'Não foi possível falar com o servidor de licenças.';
      _erro = true;
    }
    await _carregar();
  }

  @override
  Widget build(BuildContext context) {
    final cor = _licenciado ? Colors.green : Colors.orange;
    return Card(
      margin: const EdgeInsets.fromLTRB(20, 16, 20, 4),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Licença do Remote Speed',
                style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            Row(children: [
              Icon(_licenciado ? Icons.verified : Icons.timer_outlined,
                  color: cor, size: 20),
              const SizedBox(width: 8),
              Expanded(child: Text(_carregando ? 'Consultando...' : _situacao)),
            ]),
            const SizedBox(height: 12),
            TextField(
              controller: _chave,
              enabled: !_carregando,
              decoration: const InputDecoration(
                labelText: 'Chave de ativação',
                border: OutlineInputBorder(),
                isDense: true,
              ),
            ),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              ElevatedButton(
                onPressed: _carregando ? null : () => _ativar(),
                child: const Text('Ativar neste computador'),
              ),
              if (_licenciado)
                OutlinedButton(
                  onPressed: _carregando ? null : () => _ativar(desativar: true),
                  child: const Text('Liberar a vaga deste computador'),
                ),
              if (!_licenciado)
                TextButton(
                  onPressed: () => launchUrlString(_kComprar),
                  child: const Text('Comprar licença'),
                ),
            ]),
            if (_mensagem.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(_mensagem,
                    style: TextStyle(color: _erro ? Colors.red : Colors.green)),
              ),
          ],
        ),
      ),
    );
  }
}
