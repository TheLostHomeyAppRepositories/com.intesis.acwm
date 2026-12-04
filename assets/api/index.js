'use strict'

/*
  Copyright (c) 2019 Ramón Baas

  Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
  The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

  NodeJS code to control an airconditioner via an Intesis (airconwithme) web server
*/

const http = require('http')
const zlib = require('zlib')

class IntesisACWM {

    constructor(ip, auto) {
        this.ip = ip
        this.auto = (auto == null ? true : auto) // auto login
        this.username = 'admin'
        this.password = 'admin'
        this.session = null;
    }

    // init: Get reference information
    // The file 'data.json' should be accessible on the web server without authentication
    init() {
        return new Promise((resolve, reject) => {
            const url = {
                host: this.ip,
                path: '/js/data/data.json',
                encoding: 'utf8',
                timeout: 5000
            }
            const req = http.get(url, response => {
                const {statusCode} = response
                const chunks = []
                response.on('data', x => chunks.push(x))
                response.on('end', () => {
                    if (statusCode !== 200) {
                        return reject('Cannot load ' + url.path)
                    }
                    try {
                        this.ref = JSON.parse(zlib.unzipSync(Buffer.concat(chunks)).toString())
                        resolve(this.ref)
                    } catch (err) {
                        reject(err)
                    }
                })
                response.on('error', reject)
            })
            req.on('timeout', () => req.destroy(new Error('Request timed out')))
            req.on('error', reject)
        })
    }

    // writeCommand: write a command to the unit via port 80
    // Expected only to be used internally
    // retried: set when this call is the retry after an automatic login, to prevent endless loops
    writeCommand(cmd, data, retried = false) {
        return new Promise((resolve, reject) => {
                const payload = JSON.stringify({
                    command: cmd,
                    data: data
                })
                const options = {
                    hostname: this.ip,
                    path: '/api.cgi',
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(payload)
                    },
                    timeout: 2000,
                }
                const req = http.request(options, (res) => {
                    const chunks = []
                    res.on('data', (d) => chunks.push(d))
                    res.on('error', (err) => reject(err))
                    res.on('end', async () => {
                        let result;

                        try {
                            result = JSON.parse(Buffer.concat(chunks).toString())
                        } catch {
                            reject('not a json response');
                            return;
                        }

                        result.code = res.statusCode;

                        if (result.success) {
                            return resolve(result);
                        }

                        // auto login
                        if (this.auto && !retried && cmd !== 'login' && result.error && result.error.code === 1) {
                            try {
                                await this.login(this.username, this.password);
                                data.sessionID = this.session; // update session ID
                                return resolve(await this.writeCommand(cmd, data, true));
                            } catch (error) {
                                return reject(error)
                            }
                        }
                        reject(result);
                    })
                });
                // The timeout option only emits an event, the request has to be aborted manually
                req.on('timeout', () => req.destroy(new Error('Request timed out')));
                req.on('error', (err) => reject(err));
                req.write(payload);
                req.end();
            }
        )
    }

    // getInfo: get info about the unit
    // This function does not need autorization
    async getInfo() {
        let result = await this.writeCommand('getinfo', null)
        if (result.success) {
            this.info = result.data.info
            return this.info;
        }
        throw result;
    }

    // Login to the web interface (most functions need authorization to work)
    // Provide a username and password (default is admin, admin)
    async login(username, password) {
        let result = await this.writeCommand('login', {
            username: username,
            password: password
        });

        if (result.success) {
            this.username = username;
            this.password = password;
            this.session = result.data.id.sessionID;
            return result;
        }
        throw result;
    }

    // logout: end the session
    logout() {
        let session = this.session
        delete this.session
        return this.writeCommand('logout', {sessionID: session})
    }

    // getSession: return the session identifier
    getSession() {
        return this.session
    }

    async getCurrentConfig() {
        let result = await this.writeCommand('getcurrentconfig', {sessionID: this.session})
        if (result.success) {
            return result.data.config;
        }
        throw result;
    }

    // getAvailableDataPoints: return the list of uids of the datapoints that are supported by this device
    async getAvailableDataPoints() {
        let result = await this.writeCommand('getavailabledatapoints', {sessionID: this.session});
        if (result.success) {
            return result.data.dp.datapoints;
        }
        throw result;
    }

    // getDataPointValue: get the value of a certain datapoint (use 'null' to get all)
    async getDataPointValue(uid) {
        let result = await this.writeCommand('getdatapointvalue', {sessionID: this.session, uid: uid || 'all'})
        if (result.success) {
            return result.data.dpval;
        }
        throw result;
    }

    // setDataPointValue:
    async setDataPointValue(uid, value) {
        let result = await this.writeCommand('setdatapointvalue', {sessionID: this.session, uid: uid, value: value});
        if (result.success) {
            return result;
        }
        throw result;
    }

    // identify: flash the light on de device to identify it
    identify() {
        return this.writeCommand('identify', {sessionID: this.session})
    }

    // reboot: reboot the device
    reboot() {
        return this.writeCommand('reboot', {sessionID: this.session})
    }

    // Not implemented:
    // - update_password { sessionID, currentPass, newPass }
    // - wpsstart { sessionID }
    // - setdefaults { sessionID }
    // - setconfig { sessionID, ip, netmask, dfltgw, dhcp, ssid, security, lastconfigdatetime }
    // - getaplist { sessionID }

}

module.exports = IntesisACWM
