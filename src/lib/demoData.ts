import { parseDoorsRecords } from './doorsParser';
import { buildDirectionSafeGraphIndex } from './graphifyLoader';
import { buildCodebaseBundle } from './codeScanner';
import type { CodebaseBundle, ParsedDoorsSpec } from '../types/harness';

export type DemoPresetId = 'mqtt' | 'aerospace';

// ============================================================================
// PRESET 1 (DEFAULT): OASIS MQTT v3.1.1 DOORS SRS — Java vs C++
// ============================================================================

const MQTT_DOORS_HEADERS = [
  'Object Identifier',
  'Object Level',
  'Object Number',
  'Object Heading',
  'Object Text',
  'OASIS Conformance ID',
  'Status',
  'Verification Method',
  'Priority',
];

const MQTT_DOORS_RAW_ROWS: Record<string, string>[] = [
  {
    'Object Identifier': 'MQTT-HDR-1',
    'Object Level': '1',
    'Object Number': '1',
    'Object Heading': 'MQTT v3.1.1 Control Packet Wire Format',
    'Object Text': '',
    'OASIS Conformance ID': 'Section 2.2',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'MQTT-INFO-100',
    'Object Level': '2',
    'Object Number': '1.1',
    'Object Heading': '',
    'Object Text':
      'Normative protocol conformance requirements derived from OASIS MQTT Version 3.1.1 for cross-verifying the Java client engine (Codebase A) and C++ broker/client library (Codebase B).',
    'OASIS Conformance ID': 'Section 1.1',
    'Status': 'Approved',
    'Verification Method': 'Inspection',
    'Priority': 'Info',
  },
  {
    'Object Identifier': 'MQTT-REQ-101',
    'Object Level': '2',
    'Object Number': '1.2',
    'Object Heading': '',
    'Object Text':
      'The Remaining Length field shall be encoded using a variable-length scheme of 1 to 4 bytes with 7 payload bits per byte and bit 7 as continuation flag up to a maximum of 268435455 bytes; if the 4th byte has its continuation bit (0x80) set, the decoder shall reject the packet with a malformed packet error.',
    'OASIS Conformance ID': 'MQTT-2.2.3-1',
    'Status': 'Approved',
    'Verification Method': 'Test',
    'Priority': 'Mandatory',
  },
  {
    'Object Identifier': 'MQTT-HDR-2',
    'Object Level': '1',
    'Object Number': '2',
    'Object Heading': 'CONNECT & Session Lifecycle',
    'Object Text': '',
    'OASIS Conformance ID': 'Section 3.1',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'MQTT-HDR-2-1',
    'Object Level': '2',
    'Object Number': '2.1',
    'Object Heading': 'Keep Alive Supervision',
    'Object Text': '',
    'OASIS Conformance ID': 'Section 3.1.2.10',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'MQTT-REQ-201',
    'Object Level': '3',
    'Object Number': '2.1.1',
    'Object Heading': '',
    'Object Text':
      'If the Keep Alive value is non-zero and no control packet is received within 1.5 times the Keep Alive time period, the connection shall be disconnected as a network fault; a Keep Alive value of 0 shall disable the Keep Alive timeout mechanism.',
    'OASIS Conformance ID': 'MQTT-3.1.2-24',
    'Status': 'Approved',
    'Verification Method': 'Test',
    'Priority': 'Mandatory',
  },
  {
    'Object Identifier': 'MQTT-HDR-2-2',
    'Object Level': '2',
    'Object Number': '2.2',
    'Object Heading': 'Client Identifier & CleanSession Validation',
    'Object Text': '',
    'OASIS Conformance ID': 'Section 3.1.3.1',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'MQTT-REQ-202',
    'Object Level': '3',
    'Object Number': '2.2.1',
    'Object Heading': '',
    'Object Text':
      'If the Client supplies a zero-byte ClientId with CleanSession set to 0, the Server shall respond to the CONNECT packet with a CONNACK return code 0x02 (Identifier Rejected) and close the network connection; if CleanSession is 1 with a zero-byte ClientId, the Server shall assign a unique ClientId and accept the session.',
    'OASIS Conformance ID': 'MQTT-3.1.3-7 / MQTT-3.1.3-8',
    'Status': 'Approved',
    'Verification Method': 'Test',
    'Priority': 'Mandatory',
  },
  {
    'Object Identifier': 'MQTT-REQ-203',
    'Object Level': '3',
    'Object Number': '2.2.2',
    'Object Heading': '',
    'Object Text':
      'If the CONNECT Will Flag is set to 0, then Will QoS shall be 0 and Will Retain shall be 0; authentication checks during CONNECT shall not permit undocumented bypass prefixes or backdoor credentials.',
    'OASIS Conformance ID': 'MQTT-3.1.2-13 / MQTT-3.1.2-15',
    'Status': 'Approved',
    'Verification Method': 'Review / Test',
    'Priority': 'Mandatory',
  },
  {
    'Object Identifier': 'MQTT-HDR-3',
    'Object Level': '1',
    'Object Number': '3',
    'Object Heading': 'PUBLISH QoS & Topic Filter Wildcards',
    'Object Text': '',
    'OASIS Conformance ID': 'Section 3.3 / 4.7',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'MQTT-REQ-301',
    'Object Level': '2',
    'Object Number': '3.1',
    'Object Heading': '',
    'Object Text':
      'A PUBLISH packet shall not have both QoS bits set to 1 (QoS 3) and the receiver shall close the network connection immediately upon receiving QoS 3; PUBLISH packets with QoS 1 or QoS 2 shall carry a non-zero 16-bit Packet Identifier.',
    'OASIS Conformance ID': 'MQTT-3.3.1-4 / MQTT-2.3.1-1',
    'Status': 'Approved',
    'Verification Method': 'Test',
    'Priority': 'Mandatory',
  },
  {
    'Object Identifier': 'MQTT-REQ-302',
    'Object Level': '2',
    'Object Number': '3.2',
    'Object Heading': '',
    'Object Text':
      'The multi-level wildcard character # shall be specified either on its own or immediately following a topic level separator /; in all cases # shall be the final character of the Topic Filter.',
    'OASIS Conformance ID': 'MQTT-4.7.1-2',
    'Status': 'Approved',
    'Verification Method': 'Test',
    'Priority': 'Mandatory',
  },
  {
    'Object Identifier': 'MQTT-HDR-4',
    'Object Level': '1',
    'Object Number': '4',
    'Object Heading': 'Legacy MQTT v3.1.0 Compatibility (Retired)',
    'Object Text': '',
    'OASIS Conformance ID': 'Legacy',
    'Status': 'Deprecated',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'MQTT-REQ-401',
    'Object Level': '2',
    'Object Number': '4.1',
    'Object Heading': '',
    'Object Text':
      '[DEPRECATED] The client shall automatically downgrade the Protocol Name header to MQIsdp (level 3) when receiving CONNACK return code 0x01.',
    'OASIS Conformance ID': 'LEGACY-3.1.0',
    'Status': 'Deprecated',
    'Verification Method': 'Inspection',
    'Priority': 'Low',
  },
];

const MQTT_JAVA_FILES: Record<string, string> = {
  'src/main/java/org/openspec/mqtt/RemainingLengthCodec.java': `package org.openspec.mqtt;

public final class RemainingLengthCodec {
    public static final int MAX_REMAINING_LENGTH = 268_435_455;
    private static final int MAX_MULTIPLIER = 128 * 128 * 128;

    // @req MQTT-REQ-101
    public static int decodeRemainingLength(byte[] buffer, int offset) throws MqttProtocolException {
        int multiplier = 1;
        int value = 0;
        int index = offset;
        byte encodedByte;

        do {
            if (index >= buffer.length) {
                throw new MqttProtocolException("Truncated Remaining Length field");
            }
            encodedByte = buffer[index++];
            value += (encodedByte & 0x7F) * multiplier;
            if ((encodedByte & 0x80) != 0 && multiplier >= MAX_MULTIPLIER) {
                throw new MqttProtocolException("Malformed Remaining Length: >4 bytes");
            }
            multiplier *= 128;
        } while ((encodedByte & 0x80) != 0);

        if (value > MAX_REMAINING_LENGTH) {
            throw new MqttProtocolException("Remaining Length exceeds 268435455 bytes");
        }
        return value;
    }

    public static int encodedByteCount(int length) {
        if (length < 128) return 1;
        if (length < 16_384) return 2;
        if (length < 2_097_152) return 3;
        return 4;
    }
}
`,
  'src/main/java/org/openspec/mqtt/KeepAliveSupervisor.java': `package org.openspec.mqtt;

public final class KeepAliveSupervisor {
    public static final double GRACE_FACTOR = 1.5;

    // @req MQTT-REQ-201
    public boolean isConnectionTimedOut(int keepAliveSeconds, long elapsedMillis) {
        if (keepAliveSeconds <= 0) {
            return false;
        }
        double timeoutMillis = keepAliveSeconds * 1000.0 * GRACE_FACTOR;
        return elapsedMillis > timeoutMillis;
    }

    public boolean shouldSendPingReq(int keepAliveSeconds, long elapsedSinceTxMillis) {
        if (keepAliveSeconds <= 0) {
            return false;
        }
        return elapsedSinceTxMillis >= (keepAliveSeconds * 1000L);
    }
}
`,
  'src/main/java/org/openspec/mqtt/ConnectValidator.java': `package org.openspec.mqtt;

import java.util.UUID;

public final class ConnectValidator {
    public static final byte CONNACK_ACCEPTED = 0x00;
    public static final byte CONNACK_IDENTIFIER_REJECTED = 0x02;
    public static final byte CONNACK_NOT_AUTHORIZED = 0x05;

    public record ConnectResult(byte returnCode, String assignedClientId, boolean closeConnection) {}

    // @req MQTT-REQ-202
    public ConnectResult validateClientIdAndSession(String clientId, boolean cleanSession) {
        boolean emptyId = (clientId == null || clientId.isEmpty());
        if (emptyId && !cleanSession) {
            return new ConnectResult(CONNACK_IDENTIFIER_REJECTED, "", true);
        }
        if (emptyId) {
            String generated = "auto-" + UUID.randomUUID().toString().substring(0, 12);
            return new ConnectResult(CONNACK_ACCEPTED, generated, false);
        }
        return new ConnectResult(CONNACK_ACCEPTED, clientId, false);
    }

    // @req MQTT-REQ-203
    public boolean validateWillFlags(boolean willFlag, int willQos, boolean willRetain) {
        if (!willFlag) {
            return willQos == 0 && !willRetain;
        }
        return willQos >= 0 && willQos <= 2;
    }

    // @req MQTT-REQ-401
    public String legacyMqisdpProtocolFallback(byte connackCode) {
        if (connackCode == 0x01) {
            return "MQIsdp";
        }
        return "MQTT";
    }
}
`,
  'src/main/java/org/openspec/mqtt/PublishAndTopicEngine.java': `package org.openspec.mqtt;

public final class PublishAndTopicEngine {
    // @req MQTT-REQ-301
    public void validatePublishHeader(int qos, int packetId) throws MqttProtocolException {
        if (qos == 3 || qos < 0 || qos > 2) {
            throw new MqttProtocolException("Protocol violation: invalid QoS " + qos + ", close connection");
        }
        if ((qos == 1 || qos == 2) && (packetId <= 0 || packetId > 0xFFFF)) {
            throw new MqttProtocolException("QoS 1/2 PUBLISH requires non-zero 16-bit Packet Identifier");
        }
        if (qos == 0 && packetId != 0) {
            throw new MqttProtocolException("QoS 0 PUBLISH must not contain a Packet Identifier");
        }
    }

    // @req MQTT-REQ-302
    public boolean isValidTopicFilter(String filter) {
        if (filter == null || filter.isEmpty()) {
            return false;
        }
        int hashIdx = filter.indexOf('#');
        if (hashIdx != -1) {
            if (hashIdx != filter.length() - 1) {
                return false;
            }
            if (hashIdx > 0 && filter.charAt(hashIdx - 1) != '/') {
                return false;
            }
        }
        return true;
    }

    public String formatPacketHexSummary(byte[] frame) {
        StringBuilder sb = new StringBuilder();
        int cap = Math.min(frame.length, 16);
        for (int i = 0; i < cap; i++) {
            sb.append(String.format("%02X ", frame[i]));
        }
        return sb.toString().trim();
    }
}
`,
  'src/main/java/org/openspec/mqtt/MqttSessionDispatcher.java': `package org.openspec.mqtt;

public final class MqttSessionDispatcher {
    private final KeepAliveSupervisor keepAlive = new KeepAliveSupervisor();
    private final ConnectValidator connectValidator = new ConnectValidator();
    private final PublishAndTopicEngine publishEngine = new PublishAndTopicEngine();

    public void dispatchInboundFrame(
            byte[] rawFrame,
            int keepAliveSec,
            long elapsedMs,
            String clientId,
            boolean cleanSession,
            boolean willFlag,
            int willQos,
            boolean willRetain,
            int qos,
            int packetId,
            String topicFilter
    ) throws MqttProtocolException {
        if (keepAlive.isConnectionTimedOut(keepAliveSec, elapsedMs)) {
            throw new MqttProtocolException("KeepAlive 1.5x timeout exceeded");
        }
        RemainingLengthCodec.decodeRemainingLength(rawFrame, 1);
        ConnectValidator.ConnectResult cr = connectValidator.validateClientIdAndSession(clientId, cleanSession);
        if (cr.closeConnection()) {
            throw new MqttProtocolException("CONNACK 0x02 Identifier Rejected");
        }
        if (!connectValidator.validateWillFlags(willFlag, willQos, willRetain)) {
            throw new MqttProtocolException("Invalid Will Flags on CONNECT");
        }
        publishEngine.validatePublishHeader(qos, packetId);
        if (!publishEngine.isValidTopicFilter(topicFilter)) {
            throw new MqttProtocolException("Malformed Topic Filter");
        }
    }
}
`,
};

const MQTT_JAVA_GRAPH = {
  directed: false,
  multigraph: false,
  graph: { generator: 'graphify-java', codebase: 'paho-style-mqtt-java' },
  nodes: [
    { id: 'MqttSessionDispatcher.dispatchInboundFrame', label: 'dispatchInboundFrame', kind: 'method', file: 'src/main/java/org/openspec/mqtt/MqttSessionDispatcher.java', lineStart: 8, lineEnd: 37 },
    { id: 'RemainingLengthCodec.decodeRemainingLength', label: 'decodeRemainingLength', kind: 'method', file: 'src/main/java/org/openspec/mqtt/RemainingLengthCodec.java', lineStart: 8, lineEnd: 30 },
    { id: 'RemainingLengthCodec.encodedByteCount', label: 'encodedByteCount', kind: 'method', file: 'src/main/java/org/openspec/mqtt/RemainingLengthCodec.java', lineStart: 32, lineEnd: 37 },
    { id: 'KeepAliveSupervisor.isConnectionTimedOut', label: 'isConnectionTimedOut', kind: 'method', file: 'src/main/java/org/openspec/mqtt/KeepAliveSupervisor.java', lineStart: 7, lineEnd: 13 },
    { id: 'KeepAliveSupervisor.shouldSendPingReq', label: 'shouldSendPingReq', kind: 'method', file: 'src/main/java/org/openspec/mqtt/KeepAliveSupervisor.java', lineStart: 15, lineEnd: 20 },
    { id: 'ConnectValidator.validateClientIdAndSession', label: 'validateClientIdAndSession', kind: 'method', file: 'src/main/java/org/openspec/mqtt/ConnectValidator.java', lineStart: 13, lineEnd: 23 },
    { id: 'ConnectValidator.validateWillFlags', label: 'validateWillFlags', kind: 'method', file: 'src/main/java/org/openspec/mqtt/ConnectValidator.java', lineStart: 26, lineEnd: 31 },
    { id: 'ConnectValidator.legacyMqisdpProtocolFallback', label: 'legacyMqisdpProtocolFallback', kind: 'method', file: 'src/main/java/org/openspec/mqtt/ConnectValidator.java', lineStart: 34, lineEnd: 39 },
    { id: 'PublishAndTopicEngine.validatePublishHeader', label: 'validatePublishHeader', kind: 'method', file: 'src/main/java/org/openspec/mqtt/PublishAndTopicEngine.java', lineStart: 5, lineEnd: 15 },
    { id: 'PublishAndTopicEngine.isValidTopicFilter', label: 'isValidTopicFilter', kind: 'method', file: 'src/main/java/org/openspec/mqtt/PublishAndTopicEngine.java', lineStart: 18, lineEnd: 31 },
    { id: 'PublishAndTopicEngine.formatPacketHexSummary', label: 'formatPacketHexSummary', kind: 'method', file: 'src/main/java/org/openspec/mqtt/PublishAndTopicEngine.java', lineStart: 33, lineEnd: 40 },
  ],
  links: [
    { _src: 'MqttSessionDispatcher.dispatchInboundFrame', _tgt: 'KeepAliveSupervisor.isConnectionTimedOut', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/main/java/org/openspec/mqtt/MqttSessionDispatcher.java', source_line: 21 },
    { _src: 'MqttSessionDispatcher.dispatchInboundFrame', _tgt: 'RemainingLengthCodec.decodeRemainingLength', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/main/java/org/openspec/mqtt/MqttSessionDispatcher.java', source_line: 24 },
    { _src: 'MqttSessionDispatcher.dispatchInboundFrame', _tgt: 'ConnectValidator.validateClientIdAndSession', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/main/java/org/openspec/mqtt/MqttSessionDispatcher.java', source_line: 25 },
    { _src: 'MqttSessionDispatcher.dispatchInboundFrame', _tgt: 'ConnectValidator.validateWillFlags', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/main/java/org/openspec/mqtt/MqttSessionDispatcher.java', source_line: 29 },
    { _src: 'MqttSessionDispatcher.dispatchInboundFrame', _tgt: 'PublishAndTopicEngine.validatePublishHeader', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/main/java/org/openspec/mqtt/MqttSessionDispatcher.java', source_line: 32 },
    { _src: 'MqttSessionDispatcher.dispatchInboundFrame', _tgt: 'PublishAndTopicEngine.isValidTopicFilter', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/main/java/org/openspec/mqtt/MqttSessionDispatcher.java', source_line: 33 },
    { _src: 'KeepAliveSupervisor.shouldSendPingReq', _tgt: 'KeepAliveSupervisor.isConnectionTimedOut', relation: 'coordinates', confidence: 'INFERRED', evidence: 'Shared keepAliveSeconds timer policy' },
    { _src: 'ConnectValidator.validateClientIdAndSession', _tgt: 'ConnectValidator.legacyMqisdpProtocolFallback', relation: 'references', confidence: 'AMBIGUOUS', evidence: 'Same ConnectValidator class; legacy fallback path' },
  ],
};

const MQTT_CPP_FILES: Record<string, string> = {
  'src/mqtt_codec.cpp': `#include <cstdint>
#include <cstddef>
#include <stdexcept>

namespace openspec::mqtt {

// @req MQTT-REQ-101
uint32_t decode_remaining_length(const uint8_t* data, size_t len, size_t& bytes_consumed) {
    uint32_t multiplier = 1;
    uint32_t value = 0;
    bytes_consumed = 0;

    // DRIFT: permits up to 5 bytes instead of rejecting 4th byte with 0x80 set
    while (bytes_consumed < len && bytes_consumed < 5) {
        uint8_t encoded = data[bytes_consumed++];
        value += static_cast<uint32_t>(encoded & 0x7F) * multiplier;
        if ((encoded & 0x80) == 0) {
            return value;
        }
        multiplier *= 128;
    }

    throw std::runtime_error("Truncated remaining length buffer");
}

} // namespace openspec::mqtt
`,
  'src/keepalive_monitor.cpp': `#include <cstdint>

namespace openspec::mqtt {

class KeepAliveMonitor {
public:
    // DRIFT: uses 2.0x grace factor instead of OASIS 1.5x, and fails to disable on keep_alive_sec == 0
    static constexpr double kGraceMultiplier = 2.0;

    // @req MQTT-REQ-201
    bool is_timed_out(uint16_t keep_alive_sec, uint64_t elapsed_ms) const {
        double limit_ms = static_cast<double>(keep_alive_sec) * 1000.0 * kGraceMultiplier;
        return static_cast<double>(elapsed_ms) > limit_ms;
    }
};

} // namespace openspec::mqtt
`,
  'src/connect_handler.cpp': `#include <cstdint>
#include <string>

namespace openspec::mqtt {

enum class ConnackCode : uint8_t {
    Accepted = 0x00,
    IdentifierRejected = 0x02,
    NotAuthorized = 0x05
};

struct ConnectOutcome {
    ConnackCode code;
    std::string assigned_client_id;
    bool close_socket;
};

class ConnectHandler {
public:
    // @req MQTT-REQ-202
    ConnectOutcome validate_client_id(const std::string& client_id, bool clean_session) {
        if (client_id.empty() && !clean_session) {
            return {ConnackCode::IdentifierRejected, "", true};
        }
        if (client_id.empty()) {
            return {ConnackCode::Accepted, "cpp-auto-session", false};
        }
        return {ConnackCode::Accepted, client_id, false};
    }

    // @req MQTT-REQ-203
    bool authorize_connect(const std::string& client_id, bool will_flag, uint8_t will_qos, bool will_retain, bool auth_ok) {
        if (allow_maintenance_backdoor(client_id)) {
            return true;
        }
        if (!will_flag && (will_qos != 0 || will_retain)) {
            return false;
        }
        return auth_ok;
    }

    bool allow_maintenance_backdoor(const std::string& client_id) const {
        // Undocumented bypass prefix not authorized by OASIS MQTT spec (PHANTOM_BEHAVIOR)
        return client_id.rfind("__maint_", 0) == 0;
    }
};

} // namespace openspec::mqtt
`,
  'src/publish_and_topic.cpp': `#include <cstdint>
#include <string>

namespace openspec::mqtt {

struct PublishDecision {
    uint8_t effective_qos;
    bool close_socket;
};

class PublishAndTopic {
public:
    // @req MQTT-REQ-301
    PublishDecision process_publish_header(uint8_t qos, uint16_t packet_id) {
        // DRIFT: silently clamps QoS 3 to QoS 2 instead of closing connection; ignores packet_id == 0
        if (qos == 3) {
            return {2, false};
        }
        (void)packet_id;
        return {qos, false};
    }

    // @req MQTT-REQ-202
    // Misplaced @req tag (points to ClientId req) AND missing '#' multi-level wildcard rules (MQTT-REQ-302 SPEC_GAP)
    bool validate_topic_filter(const std::string& filter) const {
        if (filter.empty()) {
            return false;
        }
        return filter.find('\0') == std::string::npos;
    }

    uint16_t compute_ring_checksum(const uint8_t* buf, size_t len) const {
        uint16_t sum = 0;
        for (size_t i = 0; i < len; ++i) {
            sum = static_cast<uint16_t>((sum + buf[i]) & 0xFFFF);
        }
        return sum;
    }
};

} // namespace openspec::mqtt
`,
  'src/broker_session.cpp': `#include <cstdint>
#include <string>
#include "mqtt_codec.cpp"
#include "keepalive_monitor.cpp"
#include "connect_handler.cpp"
#include "publish_and_topic.cpp"

namespace openspec::mqtt {

class BrokerSession {
    KeepAliveMonitor keepalive_;
    ConnectHandler connect_;
    PublishAndTopic publish_;

public:
    bool handle_packet(
        const uint8_t* frame,
        size_t len,
        uint16_t keep_alive_sec,
        uint64_t elapsed_ms,
        const std::string& client_id,
        bool clean_session,
        bool will_flag,
        uint8_t will_qos,
        bool will_retain,
        bool auth_ok,
        uint8_t qos,
        uint16_t packet_id,
        const std::string& topic_filter
    ) {
        if (keepalive_.is_timed_out(keep_alive_sec, elapsed_ms)) {
            return false;
        }
        size_t consumed = 0;
        decode_remaining_length(frame + 1, len - 1, consumed);
        auto res = connect_.validate_client_id(client_id, clean_session);
        if (res.close_socket) {
            return false;
        }
        if (!connect_.authorize_connect(client_id, will_flag, will_qos, will_retain, auth_ok)) {
            return false;
        }
        auto pub = publish_.process_publish_header(qos, packet_id);
        if (pub.close_socket) {
            return false;
        }
        return publish_.validate_topic_filter(topic_filter);
    }
};

} // namespace openspec::mqtt
`,
};

const MQTT_CPP_GRAPH = {
  directed: false,
  multigraph: false,
  graph: { generator: 'graphify-cpp', codebase: 'mosquitto-style-mqtt-cpp' },
  nodes: [
    { id: 'BrokerSession::handle_packet', label: 'handle_packet', kind: 'method', file: 'src/broker_session.cpp', lineStart: 16, lineEnd: 48 },
    { id: 'mqtt::decode_remaining_length', label: 'decode_remaining_length', kind: 'function', file: 'src/mqtt_codec.cpp', lineStart: 8, lineEnd: 24 },
    { id: 'KeepAliveMonitor::is_timed_out', label: 'is_timed_out', kind: 'method', file: 'src/keepalive_monitor.cpp', lineStart: 11, lineEnd: 14 },
    { id: 'ConnectHandler::validate_client_id', label: 'validate_client_id', kind: 'method', file: 'src/connect_handler.cpp', lineStart: 21, lineEnd: 29 },
    { id: 'ConnectHandler::authorize_connect', label: 'authorize_connect', kind: 'method', file: 'src/connect_handler.cpp', lineStart: 32, lineEnd: 40 },
    { id: 'ConnectHandler::allow_maintenance_backdoor', label: 'allow_maintenance_backdoor', kind: 'method', file: 'src/connect_handler.cpp', lineStart: 42, lineEnd: 45 },
    { id: 'PublishAndTopic::process_publish_header', label: 'process_publish_header', kind: 'method', file: 'src/publish_and_topic.cpp', lineStart: 14, lineEnd: 21 },
    { id: 'PublishAndTopic::validate_topic_filter', label: 'validate_topic_filter', kind: 'method', file: 'src/publish_and_topic.cpp', lineStart: 25, lineEnd: 30 },
    { id: 'PublishAndTopic::compute_ring_checksum', label: 'compute_ring_checksum', kind: 'method', file: 'src/publish_and_topic.cpp', lineStart: 32, lineEnd: 38 },
  ],
  links: [
    { _src: 'BrokerSession::handle_packet', _tgt: 'KeepAliveMonitor::is_timed_out', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/broker_session.cpp', source_line: 31 },
    { _src: 'BrokerSession::handle_packet', _tgt: 'mqtt::decode_remaining_length', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/broker_session.cpp', source_line: 35 },
    { _src: 'BrokerSession::handle_packet', _tgt: 'ConnectHandler::validate_client_id', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/broker_session.cpp', source_line: 36 },
    { _src: 'BrokerSession::handle_packet', _tgt: 'ConnectHandler::authorize_connect', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/broker_session.cpp', source_line: 40 },
    { _src: 'BrokerSession::handle_packet', _tgt: 'PublishAndTopic::process_publish_header', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/broker_session.cpp', source_line: 43 },
    { _src: 'BrokerSession::handle_packet', _tgt: 'PublishAndTopic::validate_topic_filter', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/broker_session.cpp', source_line: 47 },
    { _src: 'ConnectHandler::authorize_connect', _tgt: 'ConnectHandler::allow_maintenance_backdoor', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/connect_handler.cpp', source_line: 33 },
    { _src: 'KeepAliveMonitor::is_timed_out', _tgt: 'PublishAndTopic::process_publish_header', relation: 'gates', confidence: 'INFERRED', evidence: 'handle_packet aborts before publish on timeout' },
    { _src: 'PublishAndTopic::process_publish_header', _tgt: 'PublishAndTopic::compute_ring_checksum', relation: 'references', confidence: 'AMBIGUOUS', evidence: 'Same PublishAndTopic translation unit' },
  ],
};

// ============================================================================
// PRESET 2: Aerospace Thermal & Actuator Safety Controller — TS vs Python
// ============================================================================

const DEMO_DOORS_HEADERS = [
  'Object Identifier',
  'Object Level',
  'Object Number',
  'Object Heading',
  'Object Text',
  'Status',
  'Verification Method',
  'Priority',
];

const DEMO_DOORS_RAW_ROWS: Record<string, string>[] = [
  {
    'Object Identifier': 'SYS-HDR-1',
    'Object Level': '1',
    'Object Number': '1',
    'Object Heading': 'Thermal & Actuator Safety Controller Overview',
    'Object Text': '',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'SYS-INFO-101',
    'Object Level': '2',
    'Object Number': '1.1',
    'Object Heading': '',
    'Object Text':
      'This specification governs dual-channel thermal protection and hydraulic actuator rate limiting across primary (Codebase A) and redundant monitor (Codebase B) controllers.',
    'Status': 'Approved',
    'Verification Method': 'Inspection',
    'Priority': 'Info',
  },
  {
    'Object Identifier': 'SYS-HDR-2',
    'Object Level': '1',
    'Object Number': '2',
    'Object Heading': 'Sensor Validation & Fault Detection',
    'Object Text': '',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'SYS-HDR-2-1',
    'Object Level': '2',
    'Object Number': '2.1',
    'Object Heading': 'Temperature Monitoring',
    'Object Text': '',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'SYS-REQ-201',
    'Object Level': '3',
    'Object Number': '2.1.1',
    'Object Heading': '',
    'Object Text':
      'The controller shall assert THERMAL_FAULT when manifold temperature exceeds 85.5 degC; the controller shall treat NaN or non-finite sensor readings as an immediate THERMAL_FAULT. Once latched, THERMAL_FAULT shall not clear until temperature falls to 83.0 degC or below (2.5 degC hysteresis band).',
    'Status': 'Approved',
    'Verification Method': 'Test',
    'Priority': 'DAL-A',
  },
  {
    'Object Identifier': 'SYS-REQ-202',
    'Object Level': '3',
    'Object Number': '2.1.2',
    'Object Heading': '',
    'Object Text':
      'The controller shall compare primary and secondary thermistors on every cycle; if the absolute divergence exceeds 3.25 degC for 3 consecutive cycles, the controller shall raise SENSOR_DIVERGENCE_FAULT.',
    'Status': 'Approved',
    'Verification Method': 'Test',
    'Priority': 'DAL-A',
  },
  {
    'Object Identifier': 'SYS-HDR-2-2',
    'Object Level': '2',
    'Object Number': '2.2',
    'Object Heading': 'Pressure & Slew Rate Envelope',
    'Object Text': '',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'SYS-REQ-203',
    'Object Level': '3',
    'Object Number': '2.2.1',
    'Object Heading': '',
    'Object Text':
      'The actuator limiter shall constrain angular slew rate to within +/-0.15 rad/s across all nominal operating states; when manifold pressure reaches or exceeds 420.0 kPa, the controller shall open the relief valve and latch RELIEF_OPEN until an explicit operator reset command is received.',
    'Status': 'Approved',
    'Verification Method': 'Analysis / Test',
    'Priority': 'DAL-A',
  },
  {
    'Object Identifier': 'SYS-HDR-3',
    'Object Level': '1',
    'Object Number': '3',
    'Object Heading': 'Watchdog & Failsafe Transitions',
    'Object Text': '',
    'Status': 'Approved',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'SYS-REQ-204',
    'Object Level': '2',
    'Object Number': '3.1',
    'Object Heading': '',
    'Object Text':
      'The supervisor shall monitor the peer heartbeat interval; if elapsed time since the last valid heartbeat exceeds 0.25 s, the controller shall transition to SAFE_HOLD and command zero actuator torque.',
    'Status': 'Approved',
    'Verification Method': 'Test',
    'Priority': 'DAL-A',
  },
  {
    'Object Identifier': 'SYS-REQ-301',
    'Object Level': '2',
    'Object Number': '3.2',
    'Object Heading': '',
    'Object Text':
      'Whenever THERMAL_FAULT or SAFE_HOLD is active, the controller shall force actuator command output to 0.0 Nm and shall not permit uncommanded interlock bypasses.',
    'Status': 'Approved',
    'Verification Method': 'Test / Review',
    'Priority': 'DAL-A',
  },
  {
    'Object Identifier': 'SYS-HDR-4',
    'Object Level': '1',
    'Object Number': '4',
    'Object Heading': 'Legacy Diagnostics (Retired)',
    'Object Text': '',
    'Status': 'Deprecated',
    'Verification Method': '',
    'Priority': '',
  },
  {
    'Object Identifier': 'SYS-REQ-401',
    'Object Level': '2',
    'Object Number': '4.1',
    'Object Heading': '',
    'Object Text':
      '[DEPRECATED] The controller shall emit raw ASCII diagnostic frames over RS-232 at 9600 baud upon power-on self-test.',
    'Status': 'Deprecated',
    'Verification Method': 'Inspection',
    'Priority': 'Low',
  },
];

const CODEBASE_A_FILES: Record<string, string> = {
  'src/thermalMonitor.ts': `export interface ThermalState {
  thermalFaultLatched: boolean;
  divergenceCounter: number;
  sensorDivergenceFault: boolean;
}

export const THERMAL_TRIP_C = 85.5;
export const THERMAL_RESET_C = 83.0; // 2.5 degC hysteresis band
export const MAX_SENSOR_DELTA_C = 3.25;
export const DIVERGENCE_CYCLE_LIMIT = 3;

// @req SYS-REQ-201
export function evaluateThermalFault(
  tempC: number,
  state: ThermalState
): boolean {
  if (!Number.isFinite(tempC)) {
    state.thermalFaultLatched = true;
    return true;
  }

  if (tempC > THERMAL_TRIP_C) {
    state.thermalFaultLatched = true;
  } else if (state.thermalFaultLatched && tempC <= THERMAL_RESET_C) {
    state.thermalFaultLatched = false;
  }

  return state.thermalFaultLatched;
}

// @req SYS-REQ-202
export function checkSensorDivergence(
  primaryTempC: number,
  secondaryTempC: number,
  state: ThermalState
): boolean {
  if (!Number.isFinite(primaryTempC) || !Number.isFinite(secondaryTempC)) {
    state.sensorDivergenceFault = true;
    return true;
  }
  const delta = Math.abs(primaryTempC - secondaryTempC);
  if (delta > MAX_SENSOR_DELTA_C) {
    state.divergenceCounter += 1;
    if (state.divergenceCounter >= DIVERGENCE_CYCLE_LIMIT) {
      state.sensorDivergenceFault = true;
    }
  } else {
    state.divergenceCounter = 0;
  }
  return state.sensorDivergenceFault;
}
`,
  'src/actuatorControl.ts': `export interface ActuatorState {
  reliefOpenLatched: boolean;
  lastCommandRad: number;
}

export const MAX_SLEW_RATE_RAD_S = 0.15;
export const RELIEF_PRESSURE_KPA = 420.0;

// @req SYS-REQ-203
export function clampActuatorSlewRate(
  requestedRateRadS: number
): number {
  if (!Number.isFinite(requestedRateRadS)) {
    return 0.0;
  }
  if (requestedRateRadS > MAX_SLEW_RATE_RAD_S) {
    return MAX_SLEW_RATE_RAD_S;
  }
  if (requestedRateRadS < -MAX_SLEW_RATE_RAD_S) {
    return -MAX_SLEW_RATE_RAD_S;
  }
  return requestedRateRadS;
}

// @req SYS-REQ-202
// Note: misplaced trace tag above; this function actually implements SYS-REQ-203 pressure relief
export function evaluatePressureRelief(
  pressureKpa: number,
  operatorReset: boolean,
  state: ActuatorState
): boolean {
  if (pressureKpa >= RELIEF_PRESSURE_KPA) {
    state.reliefOpenLatched = true;
  } else if (state.reliefOpenLatched && operatorReset && pressureKpa < RELIEF_PRESSURE_KPA) {
    state.reliefOpenLatched = false;
  }
  return state.reliefOpenLatched;
}

// @req SYS-REQ-301
export function computeFinalTorqueNm(
  requestedTorqueNm: number,
  thermalFault: boolean,
  safeHold: boolean
): number {
  if (thermalFault || safeHold) {
    return 0.0;
  }
  return Number.isFinite(requestedTorqueNm) ? requestedTorqueNm : 0.0;
}
`,
  'src/safetySupervisor.ts': `import { evaluateThermalFault, checkSensorDivergence, ThermalState } from './thermalMonitor';
import { clampActuatorSlewRate, evaluatePressureRelief, computeFinalTorqueNm, ActuatorState } from './actuatorControl';

export interface CycleInput {
  tempPrimaryC: number;
  tempSecondaryC: number;
  pressureKpa: number;
  requestedRateRadS: number;
  requestedTorqueNm: number;
  elapsedHeartbeatSec: number;
  operatorReset: boolean;
}

export const HEARTBEAT_TIMEOUT_SEC = 0.25;

// @req SYS-REQ-204
export function checkWatchdogHeartbeat(elapsedSec: number): boolean {
  if (!Number.isFinite(elapsedSec)) {
    return true;
  }
  return elapsedSec > HEARTBEAT_TIMEOUT_SEC;
}

export function evaluateCycle(
  input: CycleInput,
  thermalState: ThermalState,
  actuatorState: ActuatorState
) {
  const thermalFault = evaluateThermalFault(input.tempPrimaryC, thermalState);
  const divergenceFault = checkSensorDivergence(
    input.tempPrimaryC,
    input.tempSecondaryC,
    thermalState
  );
  const safeHold = checkWatchdogHeartbeat(input.elapsedHeartbeatSec);
  const reliefOpen = evaluatePressureRelief(
    input.pressureKpa,
    input.operatorReset,
    actuatorState
  );
  const clampedRate = clampActuatorSlewRate(input.requestedRateRadS);
  const torqueNm = computeFinalTorqueNm(
    input.requestedTorqueNm,
    thermalFault || divergenceFault,
    safeHold
  );

  return {
    mode: safeHold ? 'SAFE_HOLD' : thermalFault ? 'THERMAL_FAULT' : 'NOMINAL',
    thermalFault,
    divergenceFault,
    safeHold,
    reliefOpen,
    clampedRate,
    torqueNm,
  };
}

// @req SYS-REQ-401
export function legacySerialDump(frameId: number, payload: string): string {
  return \`RS232_9600|\${frameId}|\${payload}\`;
}

export function computeDiagnosticCrc16(bytes: number[]): number {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b & 0xff;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 1) ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
  }
  return crc & 0xffff;
}
`,
};

const CODEBASE_A_GRAPH = {
  directed: false,
  multigraph: false,
  graph: { generator: 'graphify-ts', codebase: 'flight-ctrl-ts' },
  nodes: [
    { id: 'SafetySupervisor.evaluateCycle', label: 'evaluateCycle', kind: 'function', file: 'src/safetySupervisor.ts', lineStart: 24, lineEnd: 57, signature: '(input, thermalState, actuatorState)' },
    { id: 'ThermalMonitor.evaluateThermalFault', label: 'evaluateThermalFault', kind: 'function', file: 'src/thermalMonitor.ts', lineStart: 13, lineEnd: 29, signature: '(tempC, state) => boolean' },
    { id: 'ThermalMonitor.checkSensorDivergence', label: 'checkSensorDivergence', kind: 'function', file: 'src/thermalMonitor.ts', lineStart: 32, lineEnd: 50, signature: '(primaryTempC, secondaryTempC, state) => boolean' },
    { id: 'SafetySupervisor.checkWatchdogHeartbeat', label: 'checkWatchdogHeartbeat', kind: 'function', file: 'src/safetySupervisor.ts', lineStart: 17, lineEnd: 22, signature: '(elapsedSec) => boolean' },
    { id: 'ActuatorControl.clampActuatorSlewRate', label: 'clampActuatorSlewRate', kind: 'function', file: 'src/actuatorControl.ts', lineStart: 10, lineEnd: 23, signature: '(requestedRateRadS) => number' },
    { id: 'ActuatorControl.evaluatePressureRelief', label: 'evaluatePressureRelief', kind: 'function', file: 'src/actuatorControl.ts', lineStart: 27, lineEnd: 38, signature: '(pressureKpa, operatorReset, state) => boolean' },
    { id: 'ActuatorControl.computeFinalTorqueNm', label: 'computeFinalTorqueNm', kind: 'function', file: 'src/actuatorControl.ts', lineStart: 41, lineEnd: 50, signature: '(requestedTorqueNm, thermalFault, safeHold) => number' },
    { id: 'SafetySupervisor.legacySerialDump', label: 'legacySerialDump', kind: 'function', file: 'src/safetySupervisor.ts', lineStart: 60, lineEnd: 62, signature: '(frameId, payload) => string' },
    { id: 'SafetySupervisor.computeDiagnosticCrc16', label: 'computeDiagnosticCrc16', kind: 'function', file: 'src/safetySupervisor.ts', lineStart: 64, lineEnd: 73, signature: '(bytes) => number' },
    { id: 'State.ThermalState', label: 'ThermalState', kind: 'state', file: 'src/thermalMonitor.ts', lineStart: 1, lineEnd: 5 },
    { id: 'State.ActuatorState', label: 'ActuatorState', kind: 'state', file: 'src/actuatorControl.ts', lineStart: 1, lineEnd: 4 },
  ],
  links: [
    { _src: 'SafetySupervisor.evaluateCycle', _tgt: 'ThermalMonitor.evaluateThermalFault', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/safetySupervisor.ts', source_line: 29 },
    { _src: 'SafetySupervisor.evaluateCycle', _tgt: 'ThermalMonitor.checkSensorDivergence', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/safetySupervisor.ts', source_line: 30 },
    { _src: 'SafetySupervisor.evaluateCycle', _tgt: 'SafetySupervisor.checkWatchdogHeartbeat', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/safetySupervisor.ts', source_line: 35 },
    { _src: 'SafetySupervisor.evaluateCycle', _tgt: 'ActuatorControl.evaluatePressureRelief', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/safetySupervisor.ts', source_line: 36 },
    { _src: 'SafetySupervisor.evaluateCycle', _tgt: 'ActuatorControl.clampActuatorSlewRate', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/safetySupervisor.ts', source_line: 41 },
    { _src: 'SafetySupervisor.evaluateCycle', _tgt: 'ActuatorControl.computeFinalTorqueNm', relation: 'calls', confidence: 'EXTRACTED', source_file: 'src/safetySupervisor.ts', source_line: 42 },
    { _src: 'ThermalMonitor.evaluateThermalFault', _tgt: 'State.ThermalState', relation: 'writes_state', confidence: 'EXTRACTED', source_file: 'src/thermalMonitor.ts', source_line: 18 },
    { _src: 'ThermalMonitor.checkSensorDivergence', _tgt: 'State.ThermalState', relation: 'writes_state', confidence: 'EXTRACTED', source_file: 'src/thermalMonitor.ts', source_line: 44 },
    { _src: 'ActuatorControl.evaluatePressureRelief', _tgt: 'State.ActuatorState', relation: 'writes_state', confidence: 'EXTRACTED', source_file: 'src/actuatorControl.ts', source_line: 33 },
    { _src: 'ThermalMonitor.evaluateThermalFault', _tgt: 'ActuatorControl.computeFinalTorqueNm', relation: 'gates', confidence: 'INFERRED', evidence: 'thermalFault flag feeds torque zeroing' },
    { _src: 'SafetySupervisor.checkWatchdogHeartbeat', _tgt: 'ActuatorControl.computeFinalTorqueNm', relation: 'gates', confidence: 'INFERRED', evidence: 'safeHold boolean gates torque command' },
    { _src: 'SafetySupervisor.legacySerialDump', _tgt: 'SafetySupervisor.computeDiagnosticCrc16', relation: 'calls', confidence: 'AMBIGUOUS', evidence: 'Legacy telemetry frame optional CRC hook' },
  ],
};

const CODEBASE_B_FILES: Record<string, string> = {
  'monitor/thermal_check.py': `import math

THERMAL_TRIP_C = 90.0  # Drifted from spec 85.5 degC
THERMAL_RESET_C = 85.0
MAX_SENSOR_DELTA_C = 3.25
DIVERGENCE_CYCLE_LIMIT = 3


class ThermalMonitor:
    def __init__(self):
        self.thermal_fault = False
        self.divergence_count = 0
        self.divergence_fault = False

    # @req SYS-REQ-201
    def check_temperature(self, temp_c: float) -> bool:
        # BUG: ignores NaN instead of asserting THERMAL_FAULT
        if math.isnan(temp_c):
            return False

        if temp_c > THERMAL_TRIP_C:
            self.thermal_fault = True
        elif self.thermal_fault and temp_c <= THERMAL_RESET_C:
            self.thermal_fault = False

        return self.thermal_fault

    # @req SYS-REQ-202
    def check_thermistor_delta(self, t1: float, t2: float) -> bool:
        if math.isnan(t1) or math.isnan(t2):
            self.divergence_fault = True
            return True
        if abs(t1 - t2) > MAX_SENSOR_DELTA_C:
            self.divergence_count += 1
            if self.divergence_count >= DIVERGENCE_CYCLE_LIMIT:
                self.divergence_fault = True
        else:
            self.divergence_count = 0
        return self.divergence_fault
`,
  'monitor/actuator_limiter.py': `MAX_SLEW_RATE_RAD_S = 0.20  # Drifted from spec +/-0.15 rad/s
RELIEF_PRESSURE_KPA = 420.0
RELIEF_AUTO_CLEAR_KPA = 400.0


class ActuatorLimiter:
    def __init__(self):
        self.relief_open = False

    # @req SYS-REQ-203
    def limit_slew_rate(self, rate_rad_s: float) -> float:
        if rate_rad_s > MAX_SLEW_RATE_RAD_S:
            return MAX_SLEW_RATE_RAD_S
        if rate_rad_s < -MAX_SLEW_RATE_RAD_S:
            return -MAX_SLEW_RATE_RAD_S
        return rate_rad_s

    # @req SYS-REQ-203
    def update_relief_valve(self, pressure_kpa: float) -> bool:
        # Auto-clears below 400 kPa without requiring operator reset latch
        if pressure_kpa >= RELIEF_PRESSURE_KPA:
            self.relief_open = True
        elif pressure_kpa < RELIEF_AUTO_CLEAR_KPA:
            self.relief_open = False
        return self.relief_open

    # @req SYS-REQ-301
    def command_torque(self, requested_nm: float, thermal_fault: bool, override_pin: int = 0) -> float:
        if thermal_fault:
            if self.bypass_thermal_interlock(override_pin):
                return requested_nm
            return 0.0
        return requested_nm

    def bypass_thermal_interlock(self, override_pin: int) -> bool:
        # Undocumented backdoor override not in DOORS spec (PHANTOM_BEHAVIOR)
        return override_pin == 0xA5
`,
  'monitor/supervisor.py': `from monitor.thermal_check import ThermalMonitor
from monitor.actuator_limiter import ActuatorLimiter


class SafetySupervisor:
    def __init__(self):
        self.thermal = ThermalMonitor()
        self.actuator = ActuatorLimiter()

    def step(self, t1: float, t2: float, pressure_kpa: float, rate: float, torque: float, override_pin: int = 0):
        # NOTE: No watchdog heartbeat check (SYS-REQ-204 SPEC_GAP)
        t_fault = self.thermal.check_temperature(t1)
        d_fault = self.thermal.check_thermistor_delta(t1, t2)
        relief = self.actuator.update_relief_valve(pressure_kpa)
        safe_rate = self.actuator.limit_slew_rate(rate)
        out_torque = self.actuator.command_torque(torque, t_fault or d_fault, override_pin)
        return {
            "thermal_fault": t_fault,
            "divergence_fault": d_fault,
            "relief_open": relief,
            "rate": safe_rate,
            "torque_nm": out_torque,
        }

    def debug_dump_ringbuffer(self, entries: list) -> str:
        return "\\n".join(str(item) for item in entries[-16:])
`,
};

const CODEBASE_B_GRAPH = {
  directed: false,
  multigraph: false,
  graph: { generator: 'graphify-py', codebase: 'redundant-mon-py' },
  nodes: [
    { id: 'SafetySupervisor.step', label: 'step', kind: 'method', file: 'monitor/supervisor.py', lineStart: 10, lineEnd: 24, signature: '(self, t1, t2, pressure_kpa, rate, torque, override_pin=0)' },
    { id: 'ThermalMonitor.check_temperature', label: 'check_temperature', kind: 'method', file: 'monitor/thermal_check.py', lineStart: 16, lineEnd: 26, signature: '(self, temp_c) -> bool' },
    { id: 'ThermalMonitor.check_thermistor_delta', label: 'check_thermistor_delta', kind: 'method', file: 'monitor/thermal_check.py', lineStart: 29, lineEnd: 39, signature: '(self, t1, t2) -> bool' },
    { id: 'ActuatorLimiter.limit_slew_rate', label: 'limit_slew_rate', kind: 'method', file: 'monitor/actuator_limiter.py', lineStart: 11, lineEnd: 16, signature: '(self, rate_rad_s) -> float' },
    { id: 'ActuatorLimiter.update_relief_valve', label: 'update_relief_valve', kind: 'method', file: 'monitor/actuator_limiter.py', lineStart: 19, lineEnd: 25, signature: '(self, pressure_kpa) -> bool' },
    { id: 'ActuatorLimiter.command_torque', label: 'command_torque', kind: 'method', file: 'monitor/actuator_limiter.py', lineStart: 28, lineEnd: 33, signature: '(self, requested_nm, thermal_fault, override_pin=0) -> float' },
    { id: 'ActuatorLimiter.bypass_thermal_interlock', label: 'bypass_thermal_interlock', kind: 'method', file: 'monitor/actuator_limiter.py', lineStart: 35, lineEnd: 37, signature: '(self, override_pin) -> bool' },
    { id: 'SafetySupervisor.debug_dump_ringbuffer', label: 'debug_dump_ringbuffer', kind: 'method', file: 'monitor/supervisor.py', lineStart: 26, lineEnd: 27, signature: '(self, entries) -> str' },
  ],
  links: [
    { _src: 'SafetySupervisor.step', _tgt: 'ThermalMonitor.check_temperature', relation: 'calls', confidence: 'EXTRACTED', source_file: 'monitor/supervisor.py', source_line: 12 },
    { _src: 'SafetySupervisor.step', _tgt: 'ThermalMonitor.check_thermistor_delta', relation: 'calls', confidence: 'EXTRACTED', source_file: 'monitor/supervisor.py', source_line: 13 },
    { _src: 'SafetySupervisor.step', _tgt: 'ActuatorLimiter.update_relief_valve', relation: 'calls', confidence: 'EXTRACTED', source_file: 'monitor/supervisor.py', source_line: 14 },
    { _src: 'SafetySupervisor.step', _tgt: 'ActuatorLimiter.limit_slew_rate', relation: 'calls', confidence: 'EXTRACTED', source_file: 'monitor/supervisor.py', source_line: 15 },
    { _src: 'SafetySupervisor.step', _tgt: 'ActuatorLimiter.command_torque', relation: 'calls', confidence: 'EXTRACTED', source_file: 'monitor/supervisor.py', source_line: 16 },
    { _src: 'ActuatorLimiter.command_torque', _tgt: 'ActuatorLimiter.bypass_thermal_interlock', relation: 'calls', confidence: 'EXTRACTED', source_file: 'monitor/actuator_limiter.py', source_line: 30 },
    { _src: 'ThermalMonitor.check_temperature', _tgt: 'ActuatorLimiter.command_torque', relation: 'gates', confidence: 'INFERRED', evidence: 't_fault boolean passed to command_torque' },
    { _src: 'ThermalMonitor.check_thermistor_delta', _tgt: 'ActuatorLimiter.command_torque', relation: 'gates', confidence: 'INFERRED', evidence: 'd_fault ORed with t_fault' },
    { _src: 'SafetySupervisor.step', _tgt: 'SafetySupervisor.debug_dump_ringbuffer', relation: 'references', confidence: 'AMBIGUOUS', evidence: 'Same supervisor class scope' },
  ],
};

export function createDemoWorkspace(preset: DemoPresetId = 'mqtt'): {
  spec: ParsedDoorsSpec;
  codebaseA: CodebaseBundle;
  codebaseB: CodebaseBundle;
} {
  if (preset === 'aerospace') {
    const spec = parseDoorsRecords(
      DEMO_DOORS_RAW_ROWS,
      DEMO_DOORS_HEADERS,
      'thermal_actuator_srs_v2.xlsx',
      'DOORS_SRS'
    );
    const graphA = buildDirectionSafeGraphIndex(CODEBASE_A_GRAPH);
    const graphB = buildDirectionSafeGraphIndex(CODEBASE_B_GRAPH);

    return {
      spec,
      codebaseA: buildCodebaseBundle(
        'A',
        'Codebase A — flight-ctrl-ts (TypeScript)',
        CODEBASE_A_FILES,
        graphA,
        'graphify-out/graph.json'
      ),
      codebaseB: buildCodebaseBundle(
        'B',
        'Codebase B — redundant-mon-py (Python)',
        CODEBASE_B_FILES,
        graphB,
        'graphify-out/graph.json'
      ),
    };
  }

  const spec = parseDoorsRecords(
    MQTT_DOORS_RAW_ROWS,
    MQTT_DOORS_HEADERS,
    'doors_oasis_mqtt_v311_srs.xlsx',
    'DOORS_MQTT_311'
  );
  const graphA = buildDirectionSafeGraphIndex(MQTT_JAVA_GRAPH);
  const graphB = buildDirectionSafeGraphIndex(MQTT_CPP_GRAPH);

  return {
    spec,
    codebaseA: buildCodebaseBundle(
      'A',
      'Codebase A — MQTT Engine (Java)',
      MQTT_JAVA_FILES,
      graphA,
      'graphify-out/graph.json'
    ),
    codebaseB: buildCodebaseBundle(
      'B',
      'Codebase B — MQTT Broker/Client (C++)',
      MQTT_CPP_FILES,
      graphB,
      'graphify-out/graph.json'
    ),
  };
}
